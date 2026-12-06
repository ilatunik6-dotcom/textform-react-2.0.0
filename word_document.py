"""Read and update the main Word document while retaining the other package parts."""

from copy import deepcopy
from io import BytesIO
from unicodedata import combining, east_asian_width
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
                self.default_size = 22
                if "word/styles.xml" in archive.namelist():
                    styles = etree.fromstring(archive.read("word/styles.xml"), etree.XMLParser(
                        resolve_entities=False, no_network=True, load_dtd=False))
                    size = styles.find(W + "docDefaults/" + W + "rPrDefault/" + W + "rPr/" + W + "sz")
                    if size is not None and (size.get(W + "val") or "").isdigit():
                        self.default_size = int(size.get(W + "val"))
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

    def estimated_width(self, node, text):
        properties = node.getparent().find(W + "rPr")
        size = properties.find(W + "sz") if properties is not None else None
        half_points = size.get(W + "val") if size is not None else ""
        em = int(half_points) if half_points and half_points.isdigit() else self.default_size
        units = 0
        for char in text:
            if combining(char):
                continue
            if char in " iIl.,:;!|":
                units += .28
            elif char in "MW@%ШЩЖ" or east_asian_width(char) in {"W", "F"}:
                units += .9
            elif char.isupper() or char.isdecimal():
                units += .59
            else:
                units += .5
        return round(units * em * 10)

    @staticmethod
    def insert_fitted_run(node, start, end, value, width, fit_id):
        run = node.getparent()
        properties = run.find(W + "rPr")
        original = node.text or ""
        fitted = etree.Element(W + "r", attrib=run.attrib)
        fitted_properties = deepcopy(properties) if properties is not None else etree.Element(W + "rPr")
        previous_fit = fitted_properties.find(W + "fitText")
        if previous_fit is not None:
            fitted_properties.remove(previous_fit)
        etree.SubElement(fitted_properties, W + "fitText", {
            W + "val": str(width), W + "id": str(fit_id)
        })
        fitted.append(fitted_properties)
        etree.SubElement(fitted, W + "t", {SPACE: "preserve"}).text = value

        following = list(node.itersiblings())
        suffix = original[end:]
        if suffix or following:
            tail = etree.Element(W + "r", attrib=run.attrib)
            if properties is not None:
                tail.append(deepcopy(properties))
            if suffix:
                etree.SubElement(tail, W + "t", {SPACE: "preserve"}).text = suffix
            tail.extend(following)
            run.addnext(tail)
        node.text = original[:start]
        node.set(SPACE, "preserve")
        run.addnext(fitted)

    def export(self, replacements):
        used_ids = {node.get(W + "id") for node in self.tree.iter(W + "fitText")}
        fit_id = 1
        for start, end, value in replacements:
            spans = self.spans_for(start, end)
            width = 0
            first = spans[0][2]
            if (all(node.tag == W + "t" for _, _, node in spans)
                    and first.getparent().tag == W + "r"
                    and not any(char in value for char in "\t\r\n")):
                width = sum(self.estimated_width(node, (node.text or "")[max(0, start-left):min(right, end)-left])
                            for left, right, node in spans)
            new_width = self.estimated_width(first, value) if width else 0
            # Keep the estimated horizontal scaling between 80% and 125%.
            target_width = min(max(width, round(new_width * .8)), round(new_width * 1.25))
            fit = (0 < width <= 8000 and 0 < target_width <= 8000
                   and abs(new_width - target_width) > new_width * .10)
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
                if index == 0 and fit:
                    while str(fit_id) in used_ids:
                        fit_id += 1
                    self.insert_fitted_run(node, begin, finish, value, target_width, fit_id)
                    fit_id += 1
                    continue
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
