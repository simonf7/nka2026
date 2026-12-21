#!/usr/bin/env node

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const distDirectory = path.join(projectRoot, "dist");
const port = Number(process.env.PORT ?? 8080);
const contentTypes = new Map([
    [".html", "text/html; charset=utf-8"],
    [".css", "text/css; charset=utf-8"],
    [".js", "text/javascript; charset=utf-8"],
    [".json", "application/json; charset=utf-8"],
    [".pdf", "application/pdf"],
    [".png", "image/png"],
    [".jpg", "image/jpeg"],
    [".jpeg", "image/jpeg"],
    [".svg", "image/svg+xml"],
    [".ico", "image/x-icon"],
]);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error("PORT must be an integer between 1 and 65535.");
    process.exit(1);
}

const build = spawnSync(process.execPath, ["build.mjs"], {
    cwd: projectRoot,
    stdio: "inherit",
});
if (build.error) {
    console.error(`Could not run build.mjs: ${build.error.message}`);
    process.exit(1);
}
if (build.status !== 0) {
    const reason = build.signal ? `terminated by signal ${build.signal}` : `exited with code ${build.status}`;
    console.error(`Build failed (${reason}); server was not started.`);
    process.exit(build.status ?? 1);
}

if (!fs.existsSync(path.join(distDirectory, "index.html"))) {
    console.error("Build completed without creating dist/index.html; server was not started.");
    process.exit(1);
}

const distRoot = fs.realpathSync(distDirectory);

function isWithinDist(filePath) {
    const relativePath = path.relative(distRoot, filePath);
    return relativePath === "" || (!relativePath.startsWith(`..${path.sep}`) && relativePath !== ".." && !path.isAbsolute(relativePath));
}

async function serve(request, response) {
    if (request.method !== "GET" && request.method !== "HEAD") {
        response.writeHead(405, { Allow: "GET, HEAD" });
        response.end("Method not allowed");
        return;
    }

    let pathname;
    try {
        pathname = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname);
    } catch {
        response.writeHead(400);
        response.end("Bad request");
        return;
    }
    if (pathname.includes("\0")) {
        response.writeHead(400);
        response.end("Bad request");
        return;
    }

    let filePath = path.resolve(distRoot, `.${pathname}`);
    if (!isWithinDist(filePath)) {
        response.writeHead(404);
        response.end("Not found");
        return;
    }

    try {
        let details = await fs.promises.stat(filePath);
        if (details.isDirectory()) {
            filePath = path.join(filePath, "index.html");
            details = await fs.promises.stat(filePath);
        }
        const realFilePath = await fs.promises.realpath(filePath);
        if (!isWithinDist(realFilePath) || !details.isFile()) {
            response.writeHead(404);
            response.end("Not found");
            return;
        }
        response.writeHead(200, {
            "Content-Length": details.size,
            "Content-Type": contentTypes.get(path.extname(filePath).toLowerCase()) ?? "application/octet-stream",
            "X-Content-Type-Options": "nosniff",
        });
        if (request.method === "HEAD") {
            response.end();
            return;
        }
        const stream = fs.createReadStream(realFilePath);
        stream.on("error", (error) => {
            console.error(`Unable to read ${path.relative(distRoot, realFilePath)}: ${error.message}`);
            if (!response.headersSent) response.writeHead(500);
            response.end("Internal server error");
        });
        stream.pipe(response);
    } catch (error) {
        if (error.code === "ENOENT" || error.code === "ENOTDIR") {
            response.writeHead(404);
            response.end("Not found");
            return;
        }
        console.error(`Request failed for ${pathname}: ${error.message}`);
        response.writeHead(500);
        response.end("Internal server error");
    }
}

const server = http.createServer((request, response) => {
    void serve(request, response);
});
server.on("error", (error) => {
    console.error(`Could not start local server: ${error.message}`);
    process.exitCode = 1;
});
server.listen(port, "127.0.0.1", () => {
    console.log(`Serving dist/ at http://127.0.0.1:${port}`);
});
