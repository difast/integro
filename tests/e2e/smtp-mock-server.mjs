import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { createServer as httpServer } from "node:http";
import { join } from "node:path";
import { createServer as tlsServer } from "node:tls";

const directory = process.env.E2E_MAIL_DIRECTORY;
const auth = { cert: readFileSync(join(directory, "cert.pem")), key: readFileSync(join(directory, "key.pem")) };

function decodeBody(data) {
  const boundary = data.indexOf("\r\n\r\n");
  const head = data.slice(0, boundary);
  const body = data.slice(boundary + 4);
  const multipartBoundary = /boundary="([^"]+)"/i.exec(head)?.[1];
  if (multipartBoundary) {
    const parts = body.split(`--${multipartBoundary}`);
    const plain = parts.find(part => /^\r\nContent-Type: text\/plain\b/i.test(part));
    return plain ? decodeBody(plain.trimStart()) : "";
  }
  if (/content-transfer-encoding: base64/i.test(head)) return Buffer.from(body, "base64").toString();
  if (/content-transfer-encoding: quoted-printable/i.test(head)) {
    const bytes = body.replace(/=\r\n/g, "").replace(/=([0-9A-F]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    return Buffer.from(bytes, "latin1").toString();
  }
  return body;
}

const smtp = tlsServer(auth, socket => {
  socket.setEncoding("utf8");
  let buffer = "";
  let accepting = false;
  let recipient = "";
  let mail = [];
  socket.write("220 localhost E2E SMTP\r\n");
  socket.on("error", () => {});
  socket.on("data", async chunk => {
    buffer += chunk;
    for (;;) {
      const newline = buffer.indexOf("\r\n");
      if (newline < 0) break;
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 2);
      if (accepting && line === ".") {
        accepting = false;
        const code = /^Код входа: (\d{6})\r?$/m.exec(decodeBody(mail.join("\r\n")))?.[1];
        if (code && recipient) {
          const name = createHash("sha256").update(recipient).digest("hex");
          await writeFile(join(directory, name), code, { mode: 0o600 });
        }
        socket.write("250 Message accepted\r\n");
      } else if (accepting) mail.push(line);
      else if (line.startsWith("EHLO ")) socket.write("250-localhost\r\n250 AUTH PLAIN\r\n");
      else if (line.startsWith("AUTH PLAIN ")) socket.write("235 Authentication successful\r\n");
      else if (line.startsWith("MAIL FROM:")) socket.write("250 OK\r\n");
      else if (line.startsWith("RCPT TO:")) {
        recipient = /^RCPT TO:<([^>]+)>/i.exec(line)?.[1]?.toLowerCase() ?? "";
        socket.write("250 OK\r\n");
      } else if (line === "DATA") {
        mail = [];
        accepting = true;
        socket.write("354 End with a dot\r\n");
      } else if (line === "QUIT") socket.end("221 Bye\r\n");
      else socket.write("250 OK\r\n");
    }
  });
});

smtp.listen(3205, "127.0.0.1", () => {
  httpServer((_req,res) => res.end("ok")).listen(3206,"127.0.0.1");
});
