use super::*;
use leptos::prelude::*;
pub(crate) fn view(
    data: ReadSignal<Value>,
    _: UnsyncCallback<(&'static str, String)>,
) -> impl IntoView {
    move || {
        let snapshot = data.get();
        let id = text(&snapshot, "id");
        let name = text(&snapshot, "name");
        let guide = &snapshot["guide"];
        let body = if guide.is_null() {
            view! {<p role="status">"Chưa có hướng dẫn và hình minh họa cho bài này."</p>}
                .into_any()
        } else {
            let illustration = &guide["illustration"];
            let frames = illustration["frames"]
                .as_array()
                .cloned()
                .unwrap_or_default();
            let length = frames.len();
            let note = text(illustration, "note");
            let failed = RwSignal::new(Vec::<String>::new());
            let described = (!note.is_empty()).then_some("exercise-illustration-note");
            let steps = guide["steps"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|s| s.as_str().map(str::to_owned))
                .map(|step| view! {<li>{step}</li>})
                .collect_view();
            view!{<p class="purpose">{text(guide,"purpose")}</p><p class="equipment"><strong>"Dụng cụ"</strong>" "{text(guide,"equipment")}</p>
  {(!note.is_empty()).then(||view!{<p class="illustration-note" id="exercise-illustration-note"><strong>"Lưu ý về hình"</strong><span class="illustration-note__text">{note}</span><span>"Xem phần hướng dẫn bên dưới để biết cách tập."</span></p>})}
  <figure class="frames" class:frames--single=length==1 class:frames--stacked=illustration["stacked"]==true class:frames--wrapped=(illustration["stacked"]!=true&&length>2) role="img" aria-label=text(illustration,"alt") aria-describedby=described hidden=move||failed.with(|a|a.len()>=length)>
  {frames.iter().map(|f|{let path=text(f,"path");let picture=path.clone();let hidden=path.clone();view!{<div class=format!("frame frame--{}",text(f,"phase")) hidden=move||failed.with(|a|a.contains(&hidden))><img src=path alt="" on:error=move |_|failed.update(|a|{if !a.contains(&picture){a.push(picture.clone());}})/><figcaption>{text(f,"label")}</figcaption></div>}}).collect_view()}</figure>
  <Show when=move||!failed.with(Vec::is_empty)><p role="status">"Chưa tải được đủ hình cho bài này."</p></Show>
  <h3>"Tư thế bắt đầu"</h3><p class="start">{text(guide,"startPosition")}</p><h3>"Thực hiện"</h3><ol>{steps}</ol>
  {(guide["perSide"]==true).then(||view!{<p class="note">"Tập xong một bên rồi đổi bên. Ghi "{if guide["timed"]==true{"số giây"}else{"số lần"}}" của mỗi bên."</p>})}
  <p class="source">"Nguồn kỹ thuật"<br/><a href=text(guide,"sourceUrl") target="_blank" rel="noopener noreferrer">{text(guide,"source")}</a></p>}.into_any()
        };
        view! {<article class="guide" data-guide-id=id><h2>{name}</h2>{body}</article>}
    }
}
