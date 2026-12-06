import base64
import json
import sys

from word_document import WordDocument

try:
    payload = json.load(sys.stdin.buffer)
    word = WordDocument(base64.b64decode(payload["docx"], validate=True))
    if "replacements" in payload:
        output = {"docx": base64.b64encode(word.export(payload["replacements"]).getvalue()).decode("ascii")}
    else:
        output = {
            "text": word.text,
            "page_breaks": word.page_breaks,
            "paragraphs": [[a, b] for a, b, _ in word.paragraphs],
        }
except (ValueError, KeyError) as error:
    output = {"error": str(error)}
print(json.dumps(output))
