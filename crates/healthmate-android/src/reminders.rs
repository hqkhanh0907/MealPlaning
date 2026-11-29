use serde::{Deserialize,Serialize};
use serde_json::{Value,json};

#[derive(Debug,Clone,Copy,Default,Deserialize,Serialize)]
pub struct ReminderFlags {
    pub morning:bool, pub lunch:bool, pub evening:bool, pub weekly:bool, pub workout:bool,
}
#[derive(Debug,Clone,PartialEq,Eq)]
pub struct Reminder {
    pub id:i32,pub title:&'static str,pub body:&'static str,pub hour:u8,pub minute:u8,pub weekday:Option<u8>,
}
pub const MANAGED_IDS:[i32;11]=[101,102,103,104,151,152,153,154,155,156,157];
pub fn plan(flags:ReminderFlags,days:&[u8])->Vec<Reminder>{
    let mut entries=Vec::new();
    for (enabled,id,title,body,hour,minute,weekday) in [
        (flags.morning,101,"Bữa sáng","Hôm nay ăn gì? Ghi lại nhé.",7,30,None),
        (flags.lunch,102,"Bữa trưa","Đừng quên log bữa trưa.",12,0,None),
        (flags.evening,103,"Bữa tối","Cập nhật bữa tối nào.",18,30,None),
        (flags.weekly,104,"Tổng kết tuần","Xem tiến độ tuần qua.",20,0,Some(1)),
    ]{
        if enabled {entries.push(Reminder{id,title,body,hour,minute,weekday});}
    }
    if flags.workout{for day in 0..=6 {if days.contains(&day){entries.push(Reminder{id:151+i32::from(day),title:"Nhắc buổi tập",
        body:"Mở ứng dụng để xem lịch hôm nay.",hour:17,minute:30,weekday:Some(day+1)});}}}
    entries
}
impl Reminder {
    pub fn payload(&self)->Value {
        let mut on=json!({"hour":self.hour,"minute":self.minute,"second":0});
        if let Some(day)=self.weekday {on["weekday"]=day.into();}
        json!({"id":self.id,"title":self.title,"body":self.body,"schedule":{"on":on,"repeats":true}})
    }
}
