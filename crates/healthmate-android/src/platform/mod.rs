mod image;
mod notifications;
mod picker;
pub use notifications::{clear_reminders,notification_allowed,request_notification_permission,sync_reminders};
pub use picker::{launch_photo,recover_photos,photo_store};

use crate::photos::PhotoError;
use day_platform_android::{DayRuntime,jni::{Env,JValue,jni_str,jni_sig,objects::{JClass,JObject,JString}}};
use std::{fmt,sync::Mutex};

#[derive(Debug)]
pub enum Error { Java(day_platform_android::jni::errors::Error),Photo(PhotoError),Io(std::io::Error),State(&'static str) }
impl fmt::Display for Error {
    fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result{match self{Self::Java(e)=>e.fmt(f),Self::Photo(e)=>e.fmt(f),Self::Io(e)=>e.fmt(f),Self::State(s)=>f.write_str(s)}}
}
impl std::error::Error for Error{}
impl From<day_platform_android::jni::errors::Error> for Error{fn from(e:day_platform_android::jni::errors::Error)->Self{Self::Java(e)}}
impl From<PhotoError> for Error{fn from(e:PhotoError)->Self{Self::Photo(e)}}
impl From<std::io::Error> for Error{fn from(e:std::io::Error)->Self{Self::Io(e)}}
pub type Result<T>=std::result::Result<T,Error>;

fn with_env<T>(f:impl FnOnce(&mut Env<'_>)->Result<T>)->Result<T>{
    if !day_platform_android::vm_ready(){return Err(Error::State("Android chưa khởi tạo."));}
    day_platform_android::with_env(f)
}
fn class<'a>(env:&mut Env<'a>,name:&str)->Result<JClass<'a>>{
    let context=DayRuntime::ctx(env)?;
    let loader=env.call_method(&context,jni_str!("getClassLoader"),jni_sig!("()Ljava/lang/ClassLoader;"),&[])?.l()?;
    let name=env.new_string(name)?;
    let value=env.call_method(&loader,jni_str!("loadClass"),jni_sig!("(Ljava/lang/String;)Ljava/lang/Class;"),&[JValue::Object(&name)])?.l()?;
    Ok(JClass::cast_local(env,value)?)
}
fn activity<'a>(env:&mut Env<'a>)->Result<JObject<'a>>{
    let bridge=class(env,"dev.daybrite.day.bridge.DayBridge")?;
    let act=env.call_static_method(&bridge,jni_str!("windowActivity"),jni_sig!("(J)Landroid/app/Activity;"),&[JValue::Long(0)])?.l()?;
    if act.is_null(){return Err(Error::State("Chưa có cửa sổ Android."));}
    Ok(act)
}
fn text(env:&mut Env<'_>,value:JObject<'_>)->Result<String>{
    let value=JString::cast_local(env,value)?;Ok(day_platform_android::string_of(env,&value)?)
}
fn proxy_runtime()->Result<()>{
    static INIT:Mutex<bool>=Mutex::new(false);
    let mut initialized=INIT.lock().map_err(|_|Error::State("Không khởi tạo được cầu nối Android."))?;
    if !*initialized{
        with_env(|env|{
            let ctx=DayRuntime::ctx(env)?;
            let app=env.call_method(&ctx,jni_str!("getApplicationContext"),jni_sig!("()Landroid/content/Context;"),&[])?.l()?;
            // Day owns the JVM. Initialize the proxy library once using the application context, which survives activity recreation.
            unsafe{jni_min_helper::try_init_ndk_context(env,&app)?;}
            Ok(())
        })?;*initialized=true;
    }
    Ok(())
}
