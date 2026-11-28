use healthmate_domain::menu_suggestion::MenuRequest;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct MenuSuggestionRequest(MenuRequest);

#[wasm_bindgen(js_name = prepareMenuSuggestion)]
pub fn prepare_menu_suggestion(input: &str) -> Result<MenuSuggestionRequest, JsError> {
    MenuRequest::prepare(input)
        .map(MenuSuggestionRequest)
        .map_err(|error| JsError::new(&error))
}

#[wasm_bindgen]
impl MenuSuggestionRequest {
    #[wasm_bindgen(getter)]
    pub fn prompt(&self) -> String {
        self.0.prompt_text().to_owned()
    }

    pub fn finish(&self, response: &str) -> Result<String, JsError> {
        self.0
            .project(response)
            .map_err(|error| JsError::new(&error))
    }
}
