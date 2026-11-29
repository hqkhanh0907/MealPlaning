use super::{activity,class,image,proxy_runtime,text,with_env,Error,Result};
use crate::photos::{PhotoStore,Request,Source};
use day_platform_android::{DayRuntime,jni::{Env,JValue,jni_str,jni_sig,objects::{JObject,JObjectArray},refs::LoaderContext}};
use jni_min_helper::DynamicProxy;
use std::{collections::HashMap,path::PathBuf,sync::{LazyLock,Mutex}};
use uuid::Uuid;

static CALLBACKS:LazyLock<Mutex<HashMap<(i32,String),DynamicProxy>>>=LazyLock::new(||Mutex::new(HashMap::new()));
const PERMISSION_KEY:&str="healthmate.meal-reminder-permission";
fn files()->Result<PathBuf>{
    with_env(|env|{let s=DayRuntime::filesDirPath(env)?;Ok(PathBuf::from(day_platform_android::string_of(env,&s)?))})
}
pub fn photo_store()->Result<PhotoStore>{Ok(PhotoStore::open(files()?.join("meal-photo-work"))?)}
fn capture_file(id:&str)->Result<PathBuf>{
    let id=Uuid::parse_str(id).map_err(|_|Error::State("Mã yêu cầu ảnh không hợp lệ."))?;
    Ok(files()?.join("meal-camera-output").join(format!("{id}.jpg")))
}
fn cleanup_camera(request:&Request){
    if request.source==Source::Camera && let Ok(path)=capture_file(&request.id){let _=std::fs::remove_file(path);}
}
fn camera_uri(id:&str)->Result<String>{
    let target=capture_file(id)?;
    std::fs::create_dir_all(target.parent().ok_or(Error::State("Thiếu thư mục ảnh."))?)?;
    std::fs::OpenOptions::new().write(true).create_new(true).open(&target)?;
    let result=with_env(|env|{
        let ctx=DayRuntime::ctx(env)?;
        let package=env.call_method(&ctx,jni_str!("getPackageName"),jni_sig!("()Ljava/lang/String;"),&[])?.l()?;
        let authority=format!("{}.mealphoto",text(env,package)?);
        let authority=env.new_string(authority)?;
        let path=env.new_string(target.to_string_lossy())?;
        let file=env.new_object(jni_str!("java/io/File"),jni_sig!("(Ljava/lang/String;)V"),&[JValue::Object(&path)])?;
        let provider=class(env,"androidx.core.content.FileProvider")?;
        let uri=env.call_static_method(&provider,jni_str!("getUriForFile"),jni_sig!("(Landroid/content/Context;Ljava/lang/String;Ljava/io/File;)Landroid/net/Uri;"),
            &[JValue::Object(&ctx),JValue::Object(&authority),JValue::Object(&file)])?.l()?;
        let raw=env.call_method(&uri,jni_str!("toString"),jni_sig!("()Ljava/lang/String;"),&[])?.l()?;
        text(env,raw)
    });
    if result.is_err(){let _=std::fs::remove_file(target);}
    result
}
fn post(job:impl FnOnce(&mut Env<'_>)+Send+Sync+'static)->Result<()>{
    proxy_runtime()?;
    let accepted=DynamicProxy::post_to_main_looper(move|env|{job(env);Ok(())})?;
    if !accepted{return Err(Error::State("Không mở được cửa sổ Android."));}
    Ok(())
}
fn callback<'a>(
    env:&mut Env<'a>,key:&str,contract:&str,
    handler: impl for<'l> Fn(&mut Env<'l>,JObject<'l>)+Send+Sync+'static,
)->Result<JObject<'a>>{
    let act=activity(env)?;
    let system=env.find_class(jni_str!("java/lang/System"))?;
    let instance=env.call_static_method(&system,jni_str!("identityHashCode"),jni_sig!("(Ljava/lang/Object;)I"),&[JValue::Object(&act)])?.i()?;
    let registry=env.call_method(&act,jni_str!("getActivityResultRegistry"),jni_sig!("()Landroidx/activity/result/ActivityResultRegistry;"),&[])?.l()?;
    let contract=class(env,contract)?;
    let contract=env.new_object(&contract,jni_sig!("()V"),&[])?;
    let interface=class(env,"androidx.activity.result.ActivityResultCallback")?;
    let proxy=DynamicProxy::build(env,&LoaderContext::FromObject(&act),[&interface],move|env,_,args:JObjectArray<'_,JObject<'_>>|{
        let argument=args.get_element(env,0)?;
        handler(env,argument);
        Ok(JObject::null())
    })?;
    let java_key=env.new_string(key)?;
    let launcher=env.call_method(&registry,jni_str!("register"),jni_sig!("(Ljava/lang/String;Landroidx/activity/result/contract/ActivityResultContract;Landroidx/activity/result/ActivityResultCallback;)Landroidx/activity/result/ActivityResultLauncher;"),
        &[JValue::Object(&java_key),JValue::Object(&contract),JValue::Object(proxy.as_ref())])?.l()?;
    CALLBACKS.lock().map_err(|_|Error::State("Không giữ được yêu cầu ảnh."))?.insert((instance,key.to_owned()),proxy);
    Ok(launcher)
}
fn stage(store:PhotoStore,request:Request){
    std::thread::spawn(move||{
        let Ok(Some(uri))=store.received_uri(&request.id) else{return;};
        match image::jpeg(&uri) {
            Ok(bytes)=>{let _=store.stage_jpeg(&request.id,&uri,&bytes);}
            Err(_)=>{let _=store.stop(&request.id,false,"Không đọc được ảnh đã chọn.");}
        }
        if request.source==Source::Gallery {let _=image::grant(&uri,false);}
        cleanup_camera(&request);
    });
}
fn handle_result(env:&mut Env<'_>,store:&PhotoStore,request:&Request,result:JObject<'_>)->Result<()>{
    let code=env.call_method(&result,jni_str!("getResultCode"),jni_sig!("()I"),&[])?.i()?;
    if code!=-1 {
        store.stop(&request.id,true,"Đã hủy chọn ảnh.")?;
        cleanup_camera(request);
        return Ok(());
    }
    let uri=match request.source{
        Source::Camera=>request.expected_uri.clone().ok_or(Error::State("Thiếu đích ảnh camera."))?,
        Source::Gallery=>{
            let data=env.call_method(&result,jni_str!("getData"),jni_sig!("()Landroid/content/Intent;"),&[])?.l()?;
            if data.is_null(){return Err(Error::State("Thiếu kết quả chọn ảnh."));}
            let uri=env.call_method(&data,jni_str!("getData"),jni_sig!("()Landroid/net/Uri;"),&[])?.l()?;
            if uri.is_null(){return Err(Error::State("Thiếu nguồn ảnh."));}
            let raw=env.call_method(&uri,jni_str!("toString"),jni_sig!("()Ljava/lang/String;"),&[])?.l()?;
            text(env,raw)?
        }
    };
    if request.source==Source::Gallery {let _=image::grant(&uri,true);}
    if store.received(&request.id,&uri)?{stage(store.clone(),request.clone());}
    Ok(())
}
fn register<'a>(env:&mut Env<'a>,store:&PhotoStore,request:&Request)->Result<JObject<'a>>{
    let store=store.clone();let req=request.clone();
    callback(env,&request.registry_key(),"androidx.activity.result.contract.ActivityResultContracts$StartActivityForResult",move|env,result|{
        if handle_result(env,&store,&req,result).is_err(){
            if env.exception_check(){env.exception_clear();}
            let _=store.stop(&req.id,false,"Kết quả ảnh không hợp lệ.");cleanup_camera(&req);
        }
    })
}
fn launch(env:&mut Env<'_>,store:&PhotoStore,request:&Request)->Result<()>{
    let launcher=register(env,store,request)?;
    let action=env.new_string(if request.source==Source::Camera{"android.media.action.IMAGE_CAPTURE"}else{"android.intent.action.OPEN_DOCUMENT"})?;
    let intent=env.new_object(jni_str!("android/content/Intent"),jni_sig!("(Ljava/lang/String;)V"),&[JValue::Object(&action)])?;
    if request.source==Source::Camera {
        let uri=image::uri(env,request.expected_uri.as_deref().ok_or(Error::State("Thiếu đích ảnh camera."))?)?;
        let key=env.new_string("output")?;
        env.call_method(&intent,jni_str!("putExtra"),jni_sig!("(Ljava/lang/String;Landroid/os/Parcelable;)Landroid/content/Intent;"),&[JValue::Object(&key),JValue::Object(&uri)])?;
        env.call_method(&intent,jni_str!("addFlags"),jni_sig!("(I)Landroid/content/Intent;"),&[JValue::Int(3)])?;
        let clip=env.call_static_method(jni_str!("android/content/ClipData"),jni_str!("newRawUri"),jni_sig!("(Ljava/lang/CharSequence;Landroid/net/Uri;)Landroid/content/ClipData;"),&[JValue::Object(&key),JValue::Object(&uri)])?.l()?;
        env.call_method(&intent,jni_str!("setClipData"),jni_sig!("(Landroid/content/ClipData;)V"),&[JValue::Object(&clip)])?;
    }else{
        let category=env.new_string("android.intent.category.OPENABLE")?;let image=env.new_string("image/*")?;
        env.call_method(&intent,jni_str!("addCategory"),jni_sig!("(Ljava/lang/String;)Landroid/content/Intent;"),&[JValue::Object(&category)])?;
        env.call_method(&intent,jni_str!("setType"),jni_sig!("(Ljava/lang/String;)Landroid/content/Intent;"),&[JValue::Object(&image)])?;
        env.call_method(&intent,jni_str!("addFlags"),jni_sig!("(I)Landroid/content/Intent;"),&[JValue::Int(65)])?;
    }
    env.call_method(&launcher,jni_str!("launch"),jni_sig!("(Ljava/lang/Object;)V"),&[JValue::Object(&intent)])?;
    Ok(())
}
pub fn launch_photo(store:&PhotoStore,owner:&str,generation:&str,date:&str,meal:&str,source:Source)->Result<Request>{
    let id=Uuid::new_v4();
    let uri=if source==Source::Camera{Some(camera_uri(&id.to_string())?)}else{None};
    let request=match store.prepare(id,owner,generation,date,meal,source,uri.as_deref()){
        Ok(r)=>r,Err(e)=>{if source==Source::Camera && let Ok(p)=capture_file(&id.to_string()){let _=std::fs::remove_file(p);}return Err(e.into());}
    };
    let req=request.clone();let backend=store.clone();
    let queued=post(move|env|{
        if launch(env,&backend,&req).is_err(){
            if env.exception_check(){env.exception_clear();}
            let _=backend.stop(&req.id,false,"Không mở được ứng dụng ảnh.");cleanup_camera(&req);
        }
    });
    if let Err(e)=queued{store.stop(&request.id,false,"Không mở được ứng dụng ảnh.")?;cleanup_camera(&request);return Err(e);}
    Ok(request)
}
pub fn recover_photos(store:&PhotoStore)->Result<()>{
    let requests=store.outstanding()?;let store=store.clone();
    post(move|env|{
        let names= requests.iter().map(Request::registry_key).collect::<std::collections::HashSet<_>>();
        if let Ok(mut locks)=CALLBACKS.lock(){locks.retain(|(_,key),_|key==PERMISSION_KEY||names.contains(key));}
        for r in requests {
            if r.status=="received"{stage(store.clone(),r);}
            else if register(env,&store,&r).is_err(){
                if env.exception_check(){env.exception_clear();}
            }
        }
    })
}
pub(super) fn permission(on_result:impl Fn(bool)+Send+Sync+'static)->Result<()>{
    let on_result=std::sync::Arc::new(on_result);
    post(move|env|{
        let notify=on_result.clone();
        let result=(||->Result<()>{
            let launcher=callback(env,PERMISSION_KEY,"androidx.activity.result.contract.ActivityResultContracts$RequestPermission",move|env,value|{
                let granted=env.call_method(&value,jni_str!("booleanValue"),jni_sig!("()Z"),&[]).and_then(|v|v.z()).unwrap_or(false);notify(granted);
            })?;
            let name=env.new_string("android.permission.POST_NOTIFICATIONS")?;
            env.call_method(&launcher,jni_str!("launch"),jni_sig!("(Ljava/lang/Object;)V"),&[JValue::Object(&name)])?;Ok(())
        })();
        if result.is_err(){if env.exception_check(){env.exception_clear();}on_result(false);}
    })
}
