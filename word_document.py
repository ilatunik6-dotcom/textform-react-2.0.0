"""Read and update the main Word document while retaining the other package parts."""

from io import BytesIO
from zipfile import ZipFile, BadZipFile
from lxml import etree

PART = "word/document.xml"
W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
SPACE = "{http://www.w3.org/XML/1998/namespace}space"
WORD_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


class WordDocument:
    def __init__(self, raw):
        self.raw = raw
        try:
            with ZipFile(BytesIO(raw)) as archive:
                if sum(item.file_size for item in archive.infolist()) > 32 * 1024 * 1024:
                    raise ValueError("Распакованный DOCX превышает 32 МБ.")
                tree = etree.fromstring(archive.read(PART), etree.XMLParser(
                    resolve_entities=False, no_network=True, load_dtd=False))
                types = etree.fromstring(archive.read("[Content_Types].xml"), etree.XMLParser(
                    resolve_entities=False, no_network=True, load_dtd=False))
            if not any(node.get("PartName") == "/" + PART and
                       node.get("ContentType") == WORD_TYPE + ".main+xml"
                       for node in types):
                raise ValueError("Файл должен быть документом DOCX.")
            body = tree.find(W + "body")
            if body is None or tree.getroottree().docinfo.doctype:
                raise ValueError("Некорректная структура DOCX.")
        except (BadZipFile, KeyError, etree.XMLSyntaxError, RuntimeError, NotImplementedError) as exc:
            raise ValueError("Не удалось прочитать DOCX.") from exc

        self.tree = tree
        self.paragraphs = []
        self.page_breaks = []
        chunks = []
        offset = 0
        for paragraph in body.iter(W + "p"):
            if any(parent.tag in (W + "p", W + "del", W + "moveFrom")
                   for parent in paragraph.iterancestors()):
                continue
            spans = []
            start = offset
            before = paragraph.find(W + "pPr/" + W + "pageBreakBefore")
            if before is not None and before.get(W + "val") not in {"0", "false", "off"}:
                self.page_breaks.append(offset)
            for node in paragraph.iter():
                if node.tag not in (W + "t", W + "tab", W + "br", W + "cr"):
                    continue
                for parent in node.iterancestors():
                    if parent is paragraph or parent.tag in (W + "p", W + "del", W + "moveFrom"):
                        break
                if parent is not paragraph:
                    continue
                value = (node.text or "") if node.tag == W + "t" else (
                    "\t" if node.tag == W + "tab" else "\n")
                if value:
                    spans.append((offset, offset + len(value), node))
                    chunks.append(value)
                    offset += len(value)
                    if node.tag == W + "br" and node.get(W + "type") == "page":
                        self.page_breaks.append(offset)
            if start != offset:
                self.paragraphs.append((start, offset, spans))
            chunks.append("\n")
            offset += 1
        self.text = "".join(chunks[:-1])

    def spans_for(self, start, end):
        for left, right, spans in self.paragraphs:
            if left <= start < end <= right:
                return [(a, b, node) for a, b, node in spans if a < end and start < b]
        return []

    def export(self, replacements):
        for start, end, value in replacements:
            spans = self.spans_for(start, end)
            # Work right to left, including when multiple spans belong to the same run.
            for index in range(len(spans) - 1, -1, -1):
                left, right, node = spans[index]
                insertion = value if index == 0 else ""
                if node.tag != W + "t":
                    parent = node.getparent()
                    if insertion:
                        replacement = etree.Element(W + "t")
                        parent.replace(node, replacement)
                        node = replacement
                    else:
                        parent.remove(node)
                        continue
                begin, finish = max(0, start - left), min(right, end) - left
                original = node.text or ""
                node.text = original[:begin] + insertion + original[finish:]
                node.set(SPACE, "preserve")

        output = BytesIO()
        with ZipFile(BytesIO(self.raw)) as original, ZipFile(output, "w") as updated:
            for item in original.infolist():
                content = (etree.tostring(self.tree, encoding="UTF-8", xml_declaration=True)
                           if item.filename == PART else original.read(item))
                updated.writestr(item, content)
        output.seek(0)
        return output
