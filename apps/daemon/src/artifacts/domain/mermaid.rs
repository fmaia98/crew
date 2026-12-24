pub fn diagrams(text: &str) -> Vec<String> {
    let mut open: Option<(u8, usize, bool)> = None;
    let mut body = Vec::new();
    let mut result = Vec::new();
    for line in text.lines() {
        let rest = line.trim_start_matches(' ');
        let indent = line.len() - rest.len();
        let tick = rest.bytes().next().filter(|b| matches!(b, b'`' | b'~'));
        let fence = tick.map_or(0, |tick| rest.bytes().take_while(|b| *b == tick).count());
        if let Some((marker, min, is_mermaid)) = open {
            if indent <= 3 && tick == Some(marker) && fence >= min && rest[fence..].trim().is_empty() {
                if is_mermaid && body.iter().any(|line: &&str| !line.trim().is_empty()) {
                    result.push(body.join("\n"));
                }
                body.clear();
                open = None;
            } else if is_mermaid {
                body.push(line);
            }
        } else if indent <= 3 && fence >= 3 {
            let info = rest[fence..].trim_start();
            open = Some((tick.unwrap(), fence, info.split_whitespace().next().is_some_and(|lang| lang.eq_ignore_ascii_case("mermaid"))));
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_completed_mermaid_fences_become_artifacts() {
        let source = "Here are examples.\n````txt\n```mermaid\nflowchart TD\n```\n````\n~~~Mermaid\nsequenceDiagram\nA->>B: hi\n~~~\n```mermaid\nunfinished";
        assert_eq!(diagrams(source), ["sequenceDiagram\nA->>B: hi"]);
    }
}
