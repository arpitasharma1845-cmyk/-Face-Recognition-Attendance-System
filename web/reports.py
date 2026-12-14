"""Exports accept only rows already scoped to the requesting account."""

import csv
from io import BytesIO, StringIO
from flask import send_file, abort


def export_report(rows, title, fmt):
    keys = [
        "date",
        "period",
        "section",
        "subject",
        "roll",
        "name",
        "status",
        "time",
        "method",
        "id",
        "department",
    ]
    labels = [
        "Date",
        "Period",
        "Class",
        "Subject",
        "Roll",
        "Student",
        "Status",
        "Time (IST)",
        "Method",
        "ID",
        "Department",
    ]

    def clean(v):
        x = str(v)
        return "'" + x if x.lstrip().startswith(("=", "-", "+", "@")) else x

    values = [[clean(r[k]) for k in keys] for r in rows]
    output = BytesIO()
    if fmt == "csv":
        s = StringIO()
        writer = csv.writer(s)
        writer.writerow(labels)
        writer.writerows(values)
        output.write(s.getvalue().encode("utf-8-sig"))
    elif fmt == "xlsx":
        from openpyxl import Workbook
        from openpyxl.styles import Font, PatternFill
        from openpyxl.utils import get_column_letter

        book = Workbook()
        sheet = book.active
        sheet.title = "Attendance"
        sheet.append(labels)
        for row in values:
            sheet.append(row)
        sheet.freeze_panes = "A2"
        sheet.auto_filter.ref = sheet.dimensions
        for index, cell in enumerate(sheet[1], 1):
            cell.font = Font(color="FFFFFF", bold=True)
            cell.fill = PatternFill("solid", fgColor="193151")
            sheet.column_dimensions[get_column_letter(index)].width = [
                16,
                14,
                30,
                30,
                15,
                32,
                16,
                16,
                16,
                13,
                25,
            ][index - 1]
        book.save(output)
    elif fmt == "pdf":
        from reportlab.pdfgen.canvas import Canvas
        from reportlab.lib.pagesizes import A4, landscape
        from reportlab.lib.utils import simpleSplit

        w, h = landscape(A4)
        pdf = Canvas(output, pagesize=(w, h))
        pdf.setTitle("FaceAttend | Attendance report")
        widths = [62, 48, 108, 107, 66, 138, 64, 62, 60, 66]

        def heading():
            pdf.setFillColorRGB(0.08, 0.15, 0.26)
            pdf.setFont("Helvetica-Bold", 17)
            pdf.drawString(27, h - 37, title[:64])
            pdf.setFont("Helvetica", 10)
            pdf.drawString(
                27,
                h - 56,
                f"Attendance report   /   {len(rows)} records   /   Times in IST",
            )
            pdf.drawRightString(w - 27, h - 56, f"FaceAttend     {pdf.getPageNumber()}")
            pdf.setFillColorRGB(0.13, 0.23, 0.39)
            pdf.rect(25, h - 92, w - 50, 22, fill=1, stroke=0)
            pdf.setFillColorRGB(1, 1, 1)
            pdf.setFont("Helvetica-Bold", 9)
            for j, lab in enumerate(labels[:10]):
                pdf.drawString(29 + sum(widths[:j]), h - 84, lab)
            return h - 106

        y = heading()
        for row in values:
            cells = [
                simpleSplit(v, "Helvetica", 8, wd - 5)
                if len(v) < wd / 5
                else [
                    v[k : k + max(1, int(wd / 7.7))]
                    for k in range(0, len(v), max(1, int(wd / 7.7)))
                ]
                for wd, v in zip(widths, row)
            ]
            height = max(map(len, cells)) * 10 + 10
            if y - height < 16:
                pdf.showPage()
                y = heading()
            pdf.setFont("Helvetica", 8)
            pdf.setFillColorRGB(0.13, 0.20, 0.29)
            for j, cell in enumerate(cells):
                for line, t in enumerate(cell):
                    pdf.drawString(29 + sum(widths[:j]), y - line * 10, t)
            y -= height
            pdf.setStrokeColorRGB(0.87, 0.9, 0.94)
            pdf.line(25, y + 11, w - 25, y + 11)
        pdf.save()
    else:
        abort(400)
    output.seek(0)
    return send_file(
        output, download_name="FaceAttend-attendance." + fmt, as_attachment=True
    )
