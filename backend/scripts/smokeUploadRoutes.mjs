import http from "node:http";
import app from "../app.js";

const server = http.createServer(app);
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();

async function call(path, options = {}) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, options);
  const text = await response.text();
  return { status: response.status, body: text.slice(0, 300) };
}

console.log("limits", await call("/api/uploads/limits"));
console.log("chunk (no auth)", await call("/api/uploads/cloudinary/abc/chunk", { method: "POST" }));
console.log("status (no auth)", await call("/api/uploads/cloudinary/abc/status"));
console.log("publish (no auth)", await call("/api/uploads/cloudinary/abc/publish", { method: "POST" }));

server.close();
