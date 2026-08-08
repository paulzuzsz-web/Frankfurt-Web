const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 8080;
const root = path.join(__dirname, 'public');

const types = {
	'.html': 'text/html; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.svg': 'image/svg+xml',
	'.ico': 'image/x-icon',
};

http.createServer((req, res) => {
	const url = decodeURIComponent(req.url.split('?')[0]);
	const file = path.join(root, url === '/' ? 'index.html' : url);

	if (!file.startsWith(root)) {
		res.writeHead(403);
		return res.end('403');
	}

	fs.readFile(file, (err, data) => {
		if (err) {
			res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
			return res.end('404 - nicht gefunden');
		}
		res.writeHead(200, {
			'Content-Type': types[path.extname(file).toLowerCase()] || 'application/octet-stream',
			'Cache-Control': 'no-store',
		});
		res.end(data);
	});
}).listen(PORT, () => {
	console.log(`Website laeuft: http://localhost:${PORT}`);
	console.log('Beenden mit Strg+C');
});
