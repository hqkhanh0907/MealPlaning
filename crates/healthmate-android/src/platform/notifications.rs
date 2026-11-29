use super::{class,with_env,Error,Result};
use crate::reminders::{Reminder,MANAGED_IDS};
use day_platform_android::{DayRuntime,jni::{Env,JValue,jni_sig,jni_str,objects::JObject}};
use std::sync::Mutex;

static WRITES:Mutex<()>=Mutex::new(());

fn service<'a>(env:&mut Env<'a>,ctx:&JObject<'_>,name:&str)->Result<JObject<'a>>{
    let name=env.new_string(name)?;
    Ok(env.call_method(ctx,jni_str!("getSystemService"),jni_sig!("(Ljava/lang/String;)Ljava/lang/Object;"),&[JValue::Object(&name)])?.l()?)
}
pub fn notification_allowed()->Result<bool>{with_env(|env|{
    let ctx=DayRuntime::ctx(env)?;
    let manager=service(env,&ctx,"notification")?;
    Ok(env.call_method(&manager,jni_str!("areNotificationsEnabled"),jni_sig!("()Z"),&[])?.z()?)
})}
pub fn request_notification_permission(callback:impl Fn(bool)+Send+Sync+'static)->Result<()> {
    if day_platform_android::sdk_int()<33 {callback(notification_allowed()?);return Ok(());}
    super::picker::permission(callback)
}
pub fn clear_reminders()->Result<()> {sync_reminders(&[])}

pub fn sync_reminders(reminders:&[Reminder])->Result<()>{
    let _guard=WRITES.lock().map_err(|_|Error::State("Không lưu được lịch nhắc."))?;
    let mut seen=std::collections::HashSet::new();
    if reminders.iter().any(|r|!MANAGED_IDS.contains(&r.id)||!seen.insert(r.id)||r.hour>=24||r.minute>=60||r.weekday.is_some_and(|d|!(1..=7).contains(&d))){
        return Err(Error::State("Lịch nhắc không hợp lệ."));
    }
    with_env(|env|{
        let context=DayRuntime::ctx(env)?;
        let storage_cls=class(env,"com.capacitorjs.plugins.localnotifications.NotificationStorage")?;
        let storage=env.new_object(&storage_cls,jni_sig!("(Landroid/content/Context;)V"),&[JValue::Object(&context)])?;
        let receiver=class(env,"com.capacitorjs.plugins.localnotifications.TimedNotificationPublisher")?;
        let alarm=service(env,&context,"alarm")?;
        let notifications=service(env,&context,"notification")?;
        let intent_cls=env.find_class(jni_str!("android/content/Intent"))?;
        let intent=env.new_object(&intent_cls,jni_sig!("(Landroid/content/Context;Ljava/lang/Class;)V"),&[JValue::Object(&context),JValue::Object(&receiver)])?;
        let pending_cls=env.find_class(jni_str!("android/app/PendingIntent"))?;
        let mutable=if day_platform_android::sdk_int()>=31{0x02000000}else{0};
        for id in MANAGED_IDS {
            let pending=env.call_static_method(&pending_cls,jni_str!("getBroadcast"),
                jni_sig!("(Landroid/content/Context;ILandroid/content/Intent;I)Landroid/app/PendingIntent;"),
                &[JValue::Object(&context),JValue::Int(id),JValue::Object(&intent),JValue::Int(0x20000000|mutable)])?.l()?;
            if !pending.is_null(){env.call_method(&alarm,jni_str!("cancel"),jni_sig!("(Landroid/app/PendingIntent;)V"),&[JValue::Object(&pending)])?;}
            env.call_method(&notifications,jni_str!("cancel"),jni_sig!("(I)V"),&[JValue::Int(id)])?;
            let key=env.new_string(id.to_string())?;
            env.call_method(&storage,jni_str!("deleteNotification"),jni_sig!("(Ljava/lang/String;)V"),&[JValue::Object(&key)])?;
        }
        if reminders.is_empty(){return Ok(());}
        let cfg_cls=class(env,"com.getcapacitor.CapConfig")?;
        let cfg=env.call_static_method(&cfg_cls,jni_str!("loadDefault"),jni_sig!("(Landroid/content/Context;)Lcom/getcapacitor/CapConfig;"),&[JValue::Object(&context)])?.l()?;
        let manager_cls=class(env,"com.capacitorjs.plugins.localnotifications.LocalNotificationManager")?;
        let manager=env.new_object(&manager_cls,jni_sig!("(Lcom/capacitorjs/plugins/localnotifications/NotificationStorage;Landroid/app/Activity;Landroid/content/Context;Lcom/getcapacitor/CapConfig;)V"),
            &[JValue::Object(&storage),JValue::Object(&JObject::null()),JValue::Object(&context),JValue::Object(&cfg)])?;
        env.call_method(&manager,jni_str!("createNotificationChannel"),jni_sig!("()V"),&[])?;
        let list_cls=env.find_class(jni_str!("java/util/ArrayList"))?;
        let list=env.new_object(&list_cls,jni_sig!("()V"),&[])?;
        let object_cls=class(env,"com.getcapacitor.JSObject")?;
        let notification_cls=class(env,"com.capacitorjs.plugins.localnotifications.LocalNotification")?;
        for reminder in reminders{
            let value=env.new_string(reminder.payload().to_string())?;
            let object=env.new_object(&object_cls,jni_sig!("(Ljava/lang/String;)V"),&[JValue::Object(&value)])?;
            let parsed=env.call_static_method(&notification_cls,jni_str!("buildNotificationFromJSObject"),jni_sig!("(Lcom/getcapacitor/JSObject;)Lcom/capacitorjs/plugins/localnotifications/LocalNotification;"),
                 &[JValue::Object(&object)])?.l()?;
            env.call_method(&list,jni_str!("add"),jni_sig!("(Ljava/lang/Object;)Z"),&[JValue::Object(&parsed)])?;
        }
        let ids=env.call_method(&manager,jni_str!("schedule"),jni_sig!("(Lcom/getcapacitor/PluginCall;Ljava/util/List;)Lorg/json/JSONArray;"),
            &[JValue::Object(&JObject::null()),JValue::Object(&list)])?.l()?;
        if ids.is_null(){return Err(Error::State("Thiết bị chưa cho phép hiển thị thông báo."));}
        env.call_method(&storage,jni_str!("appendNotifications"),jni_sig!("(Ljava/util/List;)V"),&[JValue::Object(&list)])?;
        Ok(())
    })
}
