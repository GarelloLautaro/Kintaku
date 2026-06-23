import sys
import json
import os
import tempfile
import fitz  # PyMuPDF


def extract_text(doc):
    pages = []
    for i, page in enumerate(doc):
        blocks = page.get_text("blocks", sort=True)
        paragraphs = [b[4].strip() for b in blocks if b[4].strip()]
        if paragraphs:
            pages.append(f"[PAGE {i + 1}]\n" + "\n\n".join(paragraphs))
    return "\n\n".join(pages)


def extract_rich_pages(doc, out_dir):
    """Extrae texto e imágenes por página. Devuelve lista de páginas con texto y rutas de imágenes."""
    pages = []
    seen_xrefs = set()
    for i, page in enumerate(doc):
        blocks = page.get_text("blocks", sort=True)
        text_parts = [b[4].strip() for b in blocks if len(b) > 6 and b[6] == 0 and b[4].strip()]
        text = "\n\n".join(text_parts)

        image_paths = []
        for img_info in page.get_images(full=True):
            xref = img_info[0]
            if xref in seen_xrefs:
                continue
            seen_xrefs.add(xref)
            try:
                base_img = doc.extract_image(xref)
                w, h = base_img.get("width", 0), base_img.get("height", 0)
                if w < 50 or h < 50:
                    continue
                ext = base_img.get("ext", "jpg")
                img_path = os.path.join(out_dir, f"kintaku_img_p{i+1}_{xref}.{ext}")
                with open(img_path, "wb") as f:
                    f.write(base_img["image"])
                image_paths.append(img_path)
            except Exception:
                pass

        if text or image_paths:
            pages.append({"number": i + 1, "text": text, "image_paths": image_paths})

    return pages


def is_scanned(doc, text):
    """True si el PDF tiene pocas letras pero sí imágenes por página."""
    chars_per_page = len(text.strip()) / max(len(doc), 1)
    if chars_per_page > 80:
        return False
    return any(len(page.get_images()) > 0 for page in doc)


def extract_pages_as_images(doc, out_dir, dpi=150):
    """Guarda cada página como JPEG en out_dir; devuelve lista de rutas absolutas."""
    mat = fitz.Matrix(dpi / 72, dpi / 72)
    paths = []
    for i, page in enumerate(doc):
        pix = page.get_pixmap(matrix=mat, colorspace=fitz.csRGB)
        path = os.path.join(out_dir, f"kintaku_ocr_p{i + 1}.jpg")
        pix.save(path)
        paths.append(path)
    return paths


def extract_easyocr(doc, dpi=150):
    """OCR con EasyOCR (español + inglés). Lanza ImportError si no está instalado."""
    import easyocr
    import numpy as np

    reader = easyocr.Reader(['es', 'en'], gpu=False)
    mat = fitz.Matrix(dpi / 72, dpi / 72)
    pages_text = []
    for i, page in enumerate(doc):
        pix = page.get_pixmap(matrix=mat, colorspace=fitz.csRGB)
        img = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, 3)
        results = reader.readtext(img)
        page_text = "\n".join(r[1] for r in results if r[2] > 0.3)
        if page_text.strip():
            pages_text.append(f"[PAGE {i + 1}]\n{page_text}")
    return "\n\n".join(pages_text)


def main():
    if len(sys.argv) < 2:
        print(json.dumps({"error": "Uso: kintaku-pdf.py <ruta_pdf> [mode] [extra]"}), file=sys.stderr)
        sys.exit(1)

    pdf_path = sys.argv[1]
    mode = sys.argv[2] if len(sys.argv) > 2 else "text"

    try:
        doc = fitz.open(pdf_path)
        num_pages = len(doc)

        if mode == "text":
            text = extract_text(doc)
            scanned = is_scanned(doc, text)
            has_images = any(len(page.get_images()) > 0 for page in doc)
            result = {
                "type": "text",
                "content": text,
                "pages": num_pages,
                "scanned": scanned,
            }
            if has_images and not scanned:
                out_dir = tempfile.gettempdir()
                result["rich_pages"] = extract_rich_pages(doc, out_dir)
            print(json.dumps(result, ensure_ascii=False))

        elif mode == "ocr-images":
            out_dir = sys.argv[3] if len(sys.argv) > 3 else tempfile.gettempdir()
            paths = extract_pages_as_images(doc, out_dir)
            print(json.dumps({
                "type": "ocr-images",
                "paths": paths,
                "pages": num_pages,
            }, ensure_ascii=False))

        elif mode == "easyocr":
            try:
                text = extract_easyocr(doc)
                print(json.dumps({
                    "type": "text",
                    "content": text,
                    "pages": num_pages,
                    "scanned": True,
                }, ensure_ascii=False))
            except ImportError:
                print(json.dumps({"error": "easyocr_not_installed"}), file=sys.stderr)
                sys.exit(1)

        elif mode == "easyocr-rich":
            # OCR por página (texto) + imágenes embebidas de cada página
            try:
                import easyocr
                import numpy as np
            except ImportError:
                print(json.dumps({"error": "easyocr_not_installed"}), file=sys.stderr)
                sys.exit(1)

            progress_file = sys.argv[3] if len(sys.argv) > 3 else None
            out_dir = tempfile.gettempdir()
            reader = easyocr.Reader(['es', 'en'], gpu=False)
            mat = fitz.Matrix(150 / 72, 150 / 72)
            pages = []
            for i, page in enumerate(doc):
                if progress_file:
                    try:
                        with open(progress_file, 'w', encoding='utf-8') as pf:
                            json.dump({"page": i + 1, "total": num_pages}, pf)
                    except Exception:
                        pass
                # OCR
                pix = page.get_pixmap(matrix=mat, colorspace=fitz.csRGB)
                img_arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, 3)
                results = reader.readtext(img_arr)
                text = "\n".join(r[1] for r in results if r[2] > 0.3)

                if text:
                    pages.append({"number": i + 1, "text": text, "image_paths": []})

            print(json.dumps({
                "type": "easyocr-rich",
                "pages": pages,
                "total_pages": num_pages,
            }, ensure_ascii=False))

        else:
            print(json.dumps({"error": f"Modo '{mode}' no soportado"}), file=sys.stderr)
            sys.exit(1)

        doc.close()

    except Exception as e:
        print(json.dumps({"error": str(e)}), file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
