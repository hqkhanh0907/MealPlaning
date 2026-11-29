use day_platform_android::{
    DayRuntime, java,
    jni::{
        JValue, jni_sig, jni_str,
        objects::{JByteArray, JObject, JString},
    },
};
use std::path::PathBuf;
use zeroize::Zeroizing;

pub(super) fn import() -> Result<Option<Zeroizing<Vec<u8>>>, String> {
    let path = java(|env| {
        let context = DayRuntime::ctx(env)?;
        let file = env
            .call_method(
                &context,
                jni_str!("getNoBackupFilesDir"),
                jni_sig!("()Ljava/io/File;"),
                &[],
            )?
            .l()?;
        let path = env
            .call_method(
                &file,
                jni_str!("getAbsolutePath"),
                jni_sig!("()Ljava/lang/String;"),
                &[],
            )?
            .l()?;
        let text = JString::cast_local(env, path)?;
        day_platform_android::string_of(env, &text)
    })
    .ok_or("Cannot access the existing account vault")?;
    let directory = PathBuf::from(path);
    let main = directory.join("mealplan-session-v2");
    let previous = directory.join("mealplan-session-v2.bak");
    let path = if previous
        .try_exists()
        .map_err(|_| "Cannot read the existing account")?
    {
        previous
    } else {
        main
    };
    let bytes = match std::fs::read(path) {
        Ok(v) => v,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("Cannot read the existing account".into()),
    };
    if bytes.len() <= 12 {
        return Err("Existing session is unreadable".into());
    }
    let clear = java(|env| {
        let provider = env.new_string("AndroidKeyStore")?;
        let cls = env.find_class(jni_str!("java/security/KeyStore"))?;
        let keystore = env
            .call_static_method(
                &cls,
                jni_str!("getInstance"),
                jni_sig!("(Ljava/lang/String;)Ljava/security/KeyStore;"),
                &[JValue::Object(&provider)],
            )?
            .l()?;
        let null = JObject::null();
        env.call_method(
            &keystore,
            jni_str!("load"),
            jni_sig!("(Ljava/security/KeyStore$LoadStoreParameter;)V"),
            &[JValue::Object(&null)],
        )?;
        let alias = env.new_string("mealplan.session.v2")?;
        let key = env
            .call_method(
                &keystore,
                jni_str!("getKey"),
                jni_sig!("(Ljava/lang/String;[C)Ljava/security/Key;"),
                &[JValue::Object(&alias), JValue::Object(&null)],
            )?
            .l()?;
        if key.is_null() {
            return Ok(None);
        }
        let transform = env.new_string("AES/GCM/NoPadding")?;
        let cipher_cls = env.find_class(jni_str!("javax/crypto/Cipher"))?;
        let cipher = env
            .call_static_method(
                &cipher_cls,
                jni_str!("getInstance"),
                jni_sig!("(Ljava/lang/String;)Ljavax/crypto/Cipher;"),
                &[JValue::Object(&transform)],
            )?
            .l()?;
        let nonce = env.byte_array_from_slice(&bytes[..12])?;
        let spec_cls = env.find_class(jni_str!("javax/crypto/spec/GCMParameterSpec"))?;
        let spec = env.new_object(
            &spec_cls,
            jni_sig!("(I[B)V"),
            &[JValue::Int(128), JValue::Object(&nonce)],
        )?;
        env.call_method(
            &cipher,
            jni_str!("init"),
            jni_sig!("(ILjava/security/Key;Ljava/security/spec/AlgorithmParameterSpec;)V"),
            &[JValue::Int(2), JValue::Object(&key), JValue::Object(&spec)],
        )?;
        let input = env.byte_array_from_slice(&bytes[12..])?;
        let output = env
            .call_method(
                &cipher,
                jni_str!("doFinal"),
                jni_sig!("([B)[B"),
                &[JValue::Object(&input)],
            )?
            .l()?;
        let array = JByteArray::cast_local(env, output)?;
        Ok(Some(Zeroizing::new(env.convert_byte_array(&array)?)))
    })
    .flatten()
    .ok_or("Existing session cannot be decrypted")?;
    super::decode_legacy_session(&clear)
}
