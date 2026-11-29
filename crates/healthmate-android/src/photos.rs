use rusqlite::{Connection, OptionalExtension, Row, TransactionBehavior, params};
use serde::{Deserialize,Serialize};
use sha2::{Digest,Sha256};
use std::{fmt,fs,path::{Path,PathBuf},time::Duration};
use uuid::Uuid;

pub const MAX_IMAGE_BYTES:usize=8*1024*1024;
#[derive(Debug)]
pub enum PhotoError { Sql(rusqlite::Error),Io(std::io::Error),Invalid(&'static str),Owner,ConfirmationRequired,NotReady }
impl fmt::Display for PhotoError {
    fn fmt(&self,f:&mut fmt::Formatter<'_>)->fmt::Result{
        match self{Self::Sql(e)=>e.fmt(f),Self::Io(e)=>e.fmt(f),Self::Invalid(s)=>f.write_str(s),
            Self::Owner=>f.write_str("Ảnh không thuộc phiên này."),Self::ConfirmationRequired=>f.write_str("Hãy xác nhận dùng lại ảnh của phiên trước."),
            Self::NotReady=>f.write_str("Ảnh chưa sẵn sàng.")}
    }
}
impl std::error::Error for PhotoError{}
impl From<rusqlite::Error> for PhotoError {fn from(e:rusqlite::Error)->Self{Self::Sql(e)}}
impl From<std::io::Error> for PhotoError {fn from(e:std::io::Error)->Self{Self::Io(e)}}
pub type Result<T>=std::result::Result<T,PhotoError>;

#[derive(Copy,Clone,Debug,Serialize,Deserialize,PartialEq,Eq)]
#[serde(rename_all="snake_case")]
pub enum Source{Camera,Gallery}
impl Source{fn label(self)->&'static str{if self==Self::Camera{"camera"}else{"gallery"}}}

#[derive(Debug,Clone,PartialEq,Eq,Serialize,Deserialize)]
pub struct Request{
    pub id:String,pub owner:String,pub generation:String,pub date:String,pub meal:String,pub source:Source,
    pub expected_uri:Option<String>,pub status:String,pub digest:Option<String>,pub failure:Option<String>,
}
impl Request { pub fn registry_key(&self)->String{format!("healthmate.meal-photo.{}",self.id)} }

#[derive(Clone)]
pub struct PhotoStore{directory:PathBuf}
const FIELDS:&str="id,owner,generation,date,meal,source,expected_uri,status,digest,failure";

fn row(r:&Row<'_>)->rusqlite::Result<Request> {
    let source:String=r.get(5)?;
    Ok(Request{id:r.get(0)?,owner:r.get(1)?,generation:r.get(2)?,date:r.get(3)?,meal:r.get(4)?,
        source:if source=="camera"{Source::Camera}else{Source::Gallery},expected_uri:r.get(6)?,status:r.get(7)?,digest:r.get(8)?,failure:r.get(9)?})
}
fn checked_scope(record:&Request,owner:&str,generation:&str,confirm:bool)->Result<()>{
    if record.owner!=owner||owner.is_empty()||generation.is_empty(){return Err(PhotoError::Owner);}
    if record.generation!=generation && !confirm{return Err(PhotoError::ConfirmationRequired);}
    Ok(())
}
fn lookup(db:&Connection,id:&str)->Result<Request>{
    db.query_row(&format!("SELECT {FIELDS} FROM requests WHERE id=?1"),[id],row).optional()?.ok_or(PhotoError::NotReady)
}
impl PhotoStore {
    pub fn open(app_private_directory:impl AsRef<Path>)->Result<Self>{
        let directory=app_private_directory.as_ref().to_owned();fs::create_dir_all(&directory)?;
        let store=Self{directory};let db=store.connect()?;
        db.pragma_update(None,"journal_mode","WAL")?;
        db.execute_batch("CREATE TABLE IF NOT EXISTS requests(id TEXT PRIMARY KEY,owner TEXT NOT NULL,generation TEXT NOT NULL,date TEXT NOT NULL,meal TEXT NOT NULL,
           source TEXT NOT NULL CHECK(source IN('camera','gallery')),expected_uri TEXT,received_uri TEXT,status TEXT NOT NULL
           CHECK(status IN('pending','received','ready','failed','cancelled','consumed')),photo BLOB,digest TEXT,failure TEXT,created_at INTEGER NOT NULL);
           CREATE INDEX IF NOT EXISTS photo_owner ON requests(owner,created_at);")?;
        Ok(store)
    }
    fn connect(&self)->Result<Connection>{
        let db=Connection::open(self.directory.join("healthmate-photo-requests.sqlite"))?;
        db.busy_timeout(Duration::from_secs(4))?;Ok(db)
    }
    pub fn prepare(&self,id:Uuid,owner:&str,generation:&str,date:&str,meal:&str,source:Source,expected_uri:Option<&str>)->Result<Request>{
        if owner.len()!=15||!owner.bytes().all(|c|c.is_ascii_lowercase()||c.is_ascii_digit())||generation.is_empty()||date.is_empty()||meal.is_empty()
            || (source==Source::Camera)!=expected_uri.is_some()||expected_uri.is_some_and(|s|!s.starts_with("content://")){
            return Err(PhotoError::Invalid("Thông tin yêu cầu ảnh không hợp lệ."));}
        let db=self.connect()?;let id=id.to_string();
        db.execute("INSERT INTO requests(id,owner,generation,date,meal,source,expected_uri,status,created_at)
           VALUES(?1,?2,?3,?4,?5,?6,?7,'pending',unixepoch())",params![id,owner,generation,date,meal,source.label(),expected_uri])?;
        lookup(&db,&id)
    }
    pub fn for_owner(&self,owner:&str)->Result<Vec<Request>>{
        let db=self.connect()?;
        let mut q=db.prepare(&format!("SELECT {FIELDS} FROM requests WHERE owner=?1 AND status IN('pending','received','ready','failed') ORDER BY created_at DESC,rowid DESC"))?;
        Ok(q.query_map([owner],row)?.collect::<rusqlite::Result<Vec<_>>>()?)
    }
    #[cfg(target_os="android")]
    pub(crate) fn outstanding(&self)->Result<Vec<Request>> {
        let db=self.connect()?;let mut q=db.prepare(&format!("SELECT {FIELDS} FROM requests WHERE status IN('pending','received') ORDER BY rowid"))?;
        Ok(q.query_map([],row)?.collect::<rusqlite::Result<Vec<_>>>()?)
    }
    pub fn received(&self,id:&str,uri:&str)->Result<bool>{
        if !uri.starts_with("content://"){return Err(PhotoError::Invalid("Nguồn ảnh không hợp lệ."));}
        let mut db=self.connect()?;let tx=db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let record=lookup(&tx,id)?;
        if record.expected_uri.as_deref().is_some_and(|s|s!=uri){return Err(PhotoError::Invalid("Kết quả camera không khớp yêu cầu."));}
        let saved=tx.execute("UPDATE requests SET status='received',received_uri=?1 WHERE id=?2 AND status='pending'",params![uri,id])?>0;
        tx.commit()?;Ok(saved)
    }
    #[cfg(target_os="android")]
    pub(crate) fn received_uri(&self,id:&str)->Result<Option<String>>{
        Ok(self.connect()?.query_row("SELECT received_uri FROM requests WHERE id=?1 AND status='received'",[id],|r|r.get(0)).optional()?)
    }
    pub fn stage_jpeg(&self,id:&str,uri:&str,bytes:&[u8])->Result<bool>{
        if bytes.len()>MAX_IMAGE_BYTES || !bytes.starts_with(&[255,216,255]) {return Err(PhotoError::Invalid("Ảnh JPEG không hợp lệ."));}
        let key=hex::encode(Sha256::digest(bytes));
        Ok(self.connect()?.execute("UPDATE requests SET photo=?1,digest=?2,status='ready',received_uri=NULL WHERE id=?3 AND received_uri=?4 AND status='received'",
            params![bytes,key,id,uri])?>0)
    }
    pub fn image(&self,id:&str,owner:&str,generation:&str,confirm:bool)->Result<(Request,Vec<u8>)>{
        let mut db=self.connect()?;let tx=db.transaction()?;
        let record=lookup(&tx,id)?;checked_scope(&record,owner,generation,confirm)?;
        if record.status!="ready"{return Err(PhotoError::NotReady);}
        let bytes=tx.query_row("SELECT photo FROM requests WHERE id=?1",[id],|r|r.get(0))?;
        tx.commit()?;Ok((record,bytes))
    }
    pub fn finish(&self,id:&str,owner:&str,generation:&str,confirm:bool)->Result<bool>{
        let mut db=self.connect()?;let tx=db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let record=lookup(&tx,id)?;checked_scope(&record,owner,generation,confirm)?;
        if record.status=="consumed"{return Ok(false);}
        if record.status!="ready"{return Err(PhotoError::NotReady);}
        tx.execute("UPDATE requests SET status='consumed',photo=NULL WHERE id=?1",[id])?;
        tx.commit()?;Ok(true)
    }
    pub fn dismiss(&self,id:&str,owner:&str)->Result<()>{
        let db=self.connect()?;
        let record=lookup(&db,id)?;
        if record.owner!=owner{return Err(PhotoError::Owner);}
        db.execute("UPDATE requests SET status='cancelled',photo=NULL,received_uri=NULL WHERE id=?1 AND status<>'consumed'",[id])?;Ok(())
    }
    #[cfg(target_os="android")]
    pub(crate) fn stop(&self,id:&str,cancel:bool,message:&str)->Result<()>{
        self.connect()?.execute("UPDATE requests SET status=?1,failure=?2,received_uri=NULL WHERE id=?3 AND status IN('received','pending')",
            params![if cancel{"cancelled"}else{"failed"},message,id])?;Ok(())
    }
}
