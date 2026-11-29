use healthmate_android::{
    photos::{PhotoError,PhotoStore,Source},
    reminders::{MANAGED_IDS,ReminderFlags,plan},
};
use uuid::Uuid;

#[test]
fn a_restored_result_keeps_its_owner_and_requires_confirmation_after_relogin(){
    let dir=tempfile::tempdir().unwrap();
    let store=PhotoStore::open(dir.path()).unwrap();
    let id=Uuid::new_v4();
    let an="fitaccount00001";let binh="fitaccount00002";
    let uri="content://example.app.mealphoto/capture/camera.jpg";
    let op=store.prepare(id,an,"old-an","2026-11-28","lunch",Source::Camera,Some(uri)).unwrap();
    assert_eq!(op.registry_key(),format!("healthmate.meal-photo.{id}"));
    drop(store);
    let store=PhotoStore::open(dir.path()).unwrap();
    assert!(store.for_owner(binh).unwrap().is_empty());
    assert!(store.received(&id.to_string(),"content://unrelated/preview").is_err());
    assert!(store.received(&op.id,uri).unwrap());
    assert!(!store.received(&op.id,uri).unwrap());
    let bytes=[0xff,0xd8,0xff,0xe0,0xff,0xd9];
    assert!(store.stage_jpeg(&op.id,uri,&bytes).unwrap());
    assert!(!store.stage_jpeg(&op.id,uri,&bytes).unwrap());
    assert!(matches!(store.image(&op.id,binh,"new-binh",true),Err(PhotoError::Owner)));
    assert!(matches!(store.image(&op.id,an,"new-an",false),Err(PhotoError::ConfirmationRequired)));
    let (ready,img)=store.image(&op.id,an,"new-an",true).unwrap();
    assert_eq!(ready.date,"2026-11-28");assert_eq!(ready.meal,"lunch");assert_eq!(img,bytes);
    assert!(store.finish(&op.id,an,"new-an",true).unwrap());
    assert!(!store.finish(&op.id,an,"new-an",true).unwrap());
    assert!(store.for_owner(an).unwrap().is_empty());
}

#[test]
fn cancellation_and_unrelated_results_cannot_acquire_a_meal(){
    let dir=tempfile::tempdir().unwrap();let store=PhotoStore::open(dir.path()).unwrap();
    let op=store.prepare(Uuid::new_v4(),"fitaccount00001","g","2026-11-28","lunch",Source::Gallery,None).unwrap();
    assert!(store.dismiss(&op.id,"fitaccount00002").is_err());store.dismiss(&op.id,&op.owner).unwrap();
    assert!(!store.received(&op.id,"content://picker/1").unwrap());
    assert!(store.received(&Uuid::new_v4().to_string(),"content://picker/1").is_err());
    assert!(store.image(&op.id,&op.owner,"g",true).is_err());
}

#[test]
fn recurring_rules_emit_android_calendar_numbers_and_stable_ids(){
    let rules=plan(ReminderFlags{morning:true,lunch:false,evening:true,weekly:true,workout:true},&[6,0,6,10]);
    assert_eq!(rules.iter().map(|r|r.id).collect::<Vec<_>>(),[101,103,104,151,157]);
    let weekly=rules[2].payload();assert_eq!(weekly["schedule"]["repeats"],true);
    assert_eq!(weekly["schedule"]["on"],serde_json::json!({"hour":20,"minute":0,"second":0,"weekday":1}));
    assert!(rules[0].payload()["schedule"]["on"].get("weekday").is_none());
    assert_eq!(rules[4].payload()["schedule"]["on"]["weekday"],7);
    assert_eq!(MANAGED_IDS.len(),11);
    assert!(plan(ReminderFlags::default(),&[3]).is_empty());
}
