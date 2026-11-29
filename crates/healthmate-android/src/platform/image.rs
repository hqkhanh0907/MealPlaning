use super::{class,with_env,Error,Result};
use crate::photos::MAX_IMAGE_BYTES;
use day_platform_android::{DayRuntime,jni::{Env,JValue,jni_str,jni_sig,objects::{JByteArray,JObject}}};

fn stream<'a,T>(env:&mut Env<'a>,resolver:&JObject<'_>,uri:&JObject<'_>,consume:impl FnOnce(&mut Env<'a>,&JObject<'a>)->Result<T>)->Result<T>{
    let input=env.call_method(resolver,jni_str!("openInputStream"),jni_sig!("(Landroid/net/Uri;)Ljava/io/InputStream;"),&[JValue::Object(uri)])?.l()?;
    if input.is_null(){return Err(Error::State("Không đọc được ảnh đã chọn."));}
    let result=consume(env,&input);
    if env.exception_check(){env.exception_clear();}
    let closed=env.call_method(&input,jni_str!("close"),jni_sig!("()V"),&[]);
    let value=result?;closed?;Ok(value)
}
pub(super) fn uri<'a>(env:&mut Env<'a>,raw:&str)->Result<JObject<'a>>{
    let cls=env.find_class(jni_str!("android/net/Uri"))?;
    let s=env.new_string(raw)?;
    Ok(env.call_static_method(&cls,jni_str!("parse"),jni_sig!("(Ljava/lang/String;)Landroid/net/Uri;"),&[JValue::Object(&s)])?.l()?)
}
pub(super) fn grant(raw:&str,take:bool)->Result<()> {
    with_env(|env|{
        let ctx=DayRuntime::ctx(env)?;
        let resolver=env.call_method(&ctx,jni_str!("getContentResolver"),jni_sig!("()Landroid/content/ContentResolver;"),&[])?.l()?;
        let uri=uri(env,raw)?;
        if take{env.call_method(&resolver,jni_str!("takePersistableUriPermission"),jni_sig!("(Landroid/net/Uri;I)V"),&[JValue::Object(&uri),JValue::Int(1)])?;}
        else{env.call_method(&resolver,jni_str!("releasePersistableUriPermission"),jni_sig!("(Landroid/net/Uri;I)V"),&[JValue::Object(&uri),JValue::Int(1)])?;}
        Ok(())
    })
}
pub(super) fn jpeg(raw:&str)->Result<Vec<u8>> {
    with_env(|env|{
        let ctx=DayRuntime::ctx(env)?;
        let resolver=env.call_method(&ctx,jni_str!("getContentResolver"),jni_sig!("()Landroid/content/ContentResolver;"),&[])?.l()?;
        let src=uri(env,raw)?;
        let options_class=env.find_class(jni_str!("android/graphics/BitmapFactory$Options"))?;
        let options=env.new_object(&options_class,jni_sig!("()V"),&[])?;
        let decoder=env.find_class(jni_str!("android/graphics/BitmapFactory"))?;
        env.set_field(&options,jni_str!("inJustDecodeBounds"),jni_sig!("Z"),JValue::Bool(true))?;
        stream(env,&resolver,&src,|env,input|{
            env.call_static_method(&decoder,jni_str!("decodeStream"),jni_sig!("(Ljava/io/InputStream;Landroid/graphics/Rect;Landroid/graphics/BitmapFactory$Options;)Landroid/graphics/Bitmap;"),
                &[JValue::Object(input),JValue::Object(&JObject::null()),JValue::Object(&options)])?;Ok(())
        })?;
        let w=env.get_field(&options,jni_str!("outWidth"),jni_sig!("I"))?.i()?;
        let h=env.get_field(&options,jni_str!("outHeight"),jni_sig!("I"))?.i()?;
        if w<=0||h<=0{return Err(Error::State("Định dạng ảnh không được hỗ trợ."));}
        let mut sample=1;
        while w.max(h)/sample>2048 {sample*=2;}
        env.set_field(&options,jni_str!("inJustDecodeBounds"),jni_sig!("Z"),JValue::Bool(false))?;
        env.set_field(&options,jni_str!("inSampleSize"),jni_sig!("I"),JValue::Int(sample))?;
        let bitmap=stream(env,&resolver,&src,|env,input|Ok(env.call_static_method(&decoder,jni_str!("decodeStream"),
            jni_sig!("(Ljava/io/InputStream;Landroid/graphics/Rect;Landroid/graphics/BitmapFactory$Options;)Landroid/graphics/Bitmap;"),
            &[JValue::Object(input),JValue::Object(&JObject::null()),JValue::Object(&options)])?.l()?))?;
        if bitmap.is_null(){return Err(Error::State("Không giải mã được ảnh."));}
        let exif=class(env,"androidx.exifinterface.media.ExifInterface")?;
        let (flipped,rotation)=stream(env,&resolver,&src,|env,input|{
            let info=env.new_object(&exif,jni_sig!("(Ljava/io/InputStream;)V"),&[JValue::Object(input)])?;
            Ok((env.call_method(&info,jni_str!("isFlipped"),jni_sig!("()Z"),&[])?.z()?,env.call_method(&info,jni_str!("getRotationDegrees"),jni_sig!("()I"),&[])?.i()?))
        }).unwrap_or((false,0));
        let width=env.call_method(&bitmap,jni_str!("getWidth"),jni_sig!("()I"),&[])?.i()?;
        let height=env.call_method(&bitmap,jni_str!("getHeight"),jni_sig!("()I"),&[])?.i()?;
        let scale=(1024.0/width.max(height) as f32).min(1.0);
        let transform=env.new_object(jni_str!("android/graphics/Matrix"),jni_sig!("()V"),&[])?;
        env.call_method(&transform,jni_str!("setScale"),jni_sig!("(FF)V"),&[JValue::Float(if flipped{-scale}else{scale}),JValue::Float(scale)])?;
        env.call_method(&transform,jni_str!("postRotate"),jni_sig!("(F)Z"),&[JValue::Float(rotation as f32)])?;
        let cls=env.find_class(jni_str!("android/graphics/Bitmap"))?;
        let scaled=env.call_static_method(&cls,jni_str!("createBitmap"),jni_sig!("(Landroid/graphics/Bitmap;IIIILandroid/graphics/Matrix;Z)Landroid/graphics/Bitmap;"),
            &[JValue::Object(&bitmap),JValue::Int(0),JValue::Int(0),JValue::Int(width),JValue::Int(height),JValue::Object(&transform),JValue::Bool(true)])?.l()?;
        let stream=env.new_object(jni_str!("java/io/ByteArrayOutputStream"),jni_sig!("()V"),&[])?;
        let format=env.get_static_field(jni_str!("android/graphics/Bitmap$CompressFormat"),jni_str!("JPEG"),jni_sig!("Landroid/graphics/Bitmap$CompressFormat;"))?.l()?;
        let success=env.call_method(&scaled,jni_str!("compress"),jni_sig!("(Landroid/graphics/Bitmap$CompressFormat;ILjava/io/OutputStream;)Z"),
            &[JValue::Object(&format),JValue::Int(85),JValue::Object(&stream)])?.z()?;
        if !success{return Err(Error::State("Không nén được ảnh."));}
        let bytes=env.call_method(&stream,jni_str!("toByteArray"),jni_sig!("()[B"),&[])?.l()?;
        let bytes=JByteArray::cast_local(env,bytes)?;
        if bytes.len(env)?>MAX_IMAGE_BYTES{return Err(Error::State("Ảnh quá lớn."));}
        Ok(env.convert_byte_array(&bytes)?)
    })
}
