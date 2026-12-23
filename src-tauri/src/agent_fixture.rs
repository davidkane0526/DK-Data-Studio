// Compiled only in native acceptance builds; never starts in a preview download.
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    thread,
    time::Duration,
};

pub struct Fixture {
    pub base: String,
}
impl Fixture {
    pub fn start() -> std::io::Result<Self> {
        let listener = TcpListener::bind(("127.0.0.1", 0))?;
        let base = format!("http://{}/v1", listener.local_addr()?);
        thread::Builder::new()
            .name("ai-acceptance-fixture".into())
            .spawn(move || {
                for socket in listener.incoming().flatten() {
                    thread::spawn(move || {
                        let _ = serve(socket);
                    });
                }
            })?;
        Ok(Self { base })
    }
}

fn serve(mut socket: TcpStream) -> std::io::Result<()> {
    socket.set_read_timeout(Some(Duration::from_secs(5)))?;
    socket.set_write_timeout(Some(Duration::from_secs(5)))?;
    let mut reader = BufReader::new(&socket);
    let mut start = String::new();
    reader.read_line(&mut start)?;
    let mut length = 0;
    let mut authorized = false;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 || line == "\r\n" {
            break;
        }
        let lower = line.to_ascii_lowercase();
        if let Some(s) = lower.strip_prefix("content-length:") {
            length = s.trim().parse::<usize>().unwrap_or(0);
        }
        if lower.trim() == "authorization: bearer fixture-only-key" {
            authorized = true;
        }
    }
    if !authorized || length > 65536 {
        return socket.write_all(
            b"HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
        );
    }
    let mut body = vec![0; length];
    reader.read_exact(&mut body)?;
    if start.starts_with("POST /v1/redirect ") {
        return socket.write_all(b"HTTP/1.1 307 Temporary Redirect\r\nLocation: /v1/chat/completions\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    }
    if start.starts_with("POST /v1/responses ") {
        socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n")?;
        let data = "data: {\"type\":\"response.output_text.delta\",\"delta\":\"中文\"}\r\n\r\n";
        let pos = data.find("中").unwrap() + 1;
        chunk(&mut socket, &data.as_bytes()[..pos])?;
        thread::sleep(Duration::from_millis(10));
        chunk(&mut socket, &data.as_bytes()[pos..])?;
        if body.windows(5).any(|s| s == b"stall") {
            // Cancellation must close the response before the fixture sends EOF.
            thread::sleep(Duration::from_secs(15));
            return Ok(());
        }
        thread::sleep(Duration::from_millis(100));
        chunk(&mut socket, b"data: {\"type\":\"response.completed\",\"response\":{\"id\":\"resp_fixture\",\"status\":\"completed\"}}\n\n")?;
        return socket.write_all(b"0\r\n\r\n");
    }
    let data = br#"{"choices":[{"message":{"content":"OK"}}]}"#;
    write!(socket,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",data.len())?;
    socket.write_all(data)
}

fn chunk(socket: &mut TcpStream, bytes: &[u8]) -> std::io::Result<()> {
    write!(socket, "{:x}\r\n", bytes.len())?;
    socket.write_all(bytes)?;
    socket.write_all(b"\r\n")
}
