use serde_json::{json, Value};

#[derive(Default)]
pub struct Events {
    partial: Vec<u8>,
    data: Vec<String>,
    terminal: Option<Value>,
    forwarded: usize,
}

impl Events {
    pub fn feed(
        &mut self,
        bytes: &[u8],
        emit: &mut impl FnMut(Value) -> Result<(), String>,
    ) -> Result<(), String> {
        for segment in bytes.split_inclusive(|&b| b == b'\n') {
            self.partial.extend_from_slice(segment);
            if segment.ends_with(b"\n") {
                self.line(emit)?;
            }
        }
        Ok(())
    }

    fn line(&mut self, emit: &mut impl FnMut(Value) -> Result<(), String>) -> Result<(), String> {
        let raw = std::mem::take(&mut self.partial);
        let line = std::str::from_utf8(&raw)
            .map_err(|_| "云端事件不是有效 UTF-8。")?
            .trim_end_matches(['\r', '\n']);
        if let Some(value) = line.strip_prefix("data:") {
            self.data
                .push(value.strip_prefix(' ').unwrap_or(value).into());
        }
        if !line.is_empty() || self.data.is_empty() {
            return Ok(());
        }
        let data = std::mem::take(&mut self.data).join("\n");
        if data == "[DONE]" {
            return Ok(());
        }
        let event: Value = serde_json::from_str(&data).map_err(|_| "云端事件无法解析。")?;
        match event["type"].as_str().unwrap_or_default() {
            "error" => return Err("云端流式请求失败。".into()),
            "response.completed"
            | "response.failed"
            | "response.incomplete"
            | "response.cancelled" => {
                if self.terminal.is_some() || !event["response"].is_object() {
                    return Err("云端流式响应结束状态无效。".into());
                }
                self.terminal = Some(event["response"].clone());
            }
            kind @ ("response.output_text.delta" | "response.created" | "response.in_progress")
                if self.terminal.is_none() =>
            {
                self.forwarded += 1;
                if self.forwarded > 16384 {
                    return Err("云端流式事件超过本地数量限制。".into());
                }
                emit(
                    json!({"type":kind,"delta":event["delta"].as_str().unwrap_or_default(),"responseId":event["response"]["id"]}),
                )?;
            }
            _ => {}
        }
        Ok(())
    }

    pub fn finish(
        mut self,
        emit: &mut impl FnMut(Value) -> Result<(), String>,
    ) -> Result<Value, String> {
        self.line(emit)?;
        self.line(emit)?;
        self.terminal
            .ok_or_else(|| "云端流式响应没有完整结束。".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn split_utf8_multiline_sse_precise_terminal_and_incomplete() {
        let text = concat!(
            ": keepalive\r\nevent: response.output_text.delta\r\n",
            "data: {\"type\":\"response.output_text.delta\",\r\n",
            "data: \"delta\":\"中文\"}\r\n\r\n",
            "data: {\"type\":\"response.completed\",\"response\":{\"id\":\"abc\"}}\n\n",
            "data: [DONE]\n\n"
        );
        let mut events = Events::default();
        let mut emitted = Vec::new();
        let mut emit = |value| {
            emitted.push(value);
            Ok(())
        };
        for byte in text.as_bytes() {
            events.feed(&[*byte], &mut emit).unwrap();
        }
        assert_eq!(events.finish(&mut emit).unwrap()["id"], "abc");
        assert_eq!(emitted[0]["delta"], "中文");
        assert!(Events::default().finish(&mut |_| Ok(())).is_err());
    }
}
