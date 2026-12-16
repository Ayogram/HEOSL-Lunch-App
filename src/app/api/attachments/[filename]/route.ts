import fs from "fs";
import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { syncDbFromCloud } from "@/lib/db";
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
  const downloadName = filename.replace(/^\d+-/, "");

  let buf: Buffer | null = null;
  if (fs.existsSync(filePath)) {
    buf = fs.readFileSync(filePath);
  } else {
    const db = await syncDbFromCloud();
    const matched = db.emailLogs.find(
      (e) => e.attachmentStoredName === filename && e.attachmentBase64
    );
    if (matched?.attachmentBase64) {
      buf = Buffer.from(matched.attachmentBase64, "base64");
    }
  }

  if (!buf) {
    return NextResponse.json(
      { error: "Attachment file not found." },
      { status: 404 }
    );
  }

  return new NextResponse(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${downloadName}"`,
    },
  });
}
