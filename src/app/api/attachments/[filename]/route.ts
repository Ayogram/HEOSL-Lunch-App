import fs from "fs";
import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { getAttachmentPath } from "@/lib/email";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ filename: string }> }
) {
  const user = await getSessionUser();
  if (!user || user.role !== "admin") {
    return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  }

  const { filename } = await context.params;
  const filePath = getAttachmentPath(filename);

  if (!fs.existsSync(filePath)) {
    return NextResponse.json(
      { error: "Attachment file not found." },
      { status: 404 }
    );
  }

  const buf = fs.readFileSync(filePath);
  // Strip leading timestamp prefix for a clean download name
  const downloadName = filename.replace(/^\d+-/, "");

  return new NextResponse(buf, {
    status: 200,
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${downloadName}"`,
    },
  });
}
