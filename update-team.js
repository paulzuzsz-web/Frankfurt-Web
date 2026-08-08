/*
 * Holt Rollen (Name + Farbe) und Teammitglieder (Name + Profilbild) von Discord
 * und schreibt sie in team.json. Die Website liest nur die team.json.
 *
 *   node update-team.js
 *
 * Der Bot-Token wird gesucht in:
 *   1. Umgebungsvariable TOKEN
 *   2. .env neben diesem Skript
 *   3. ENV_FALLBACK (siehe unten)
 *
 * WICHTIG: Die .env niemals mit hochladen. Deployed wird nur der Ordner public/,
 * dieses Skript und die .env bleiben eine Ebene darueber und damit lokal.
 */

const fs = require('fs');
const path = require('path');

const ENV_FALLBACK = 'C:/Users/paulr/IdeaProjects/Bot-Dienstnummer/.env';
const API = 'https://discord.com/api/v10';
const CDN = 'https://cdn.discordapp.com';

function readEnv(file) {
	if (!fs.existsSync(file)) return {};
	const env = {};
	for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
		const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
		if (match) env[match[1]] = match[2].replace(/^["']|["']$/g, '');
	}
	return env;
}

function getToken() {
	if (process.env.TOKEN) return process.env.TOKEN;
	for (const file of [path.join(__dirname, '.env'), ENV_FALLBACK]) {
		const env = readEnv(file);
		if (env.TOKEN) return env.TOKEN;
	}
	return null;
}

const token = getToken();
if (!token) {
	console.error('Kein TOKEN gefunden. Lege eine .env mit  TOKEN=dein_bot_token  an.');
	process.exit(1);
}

const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'public', 'config.json'), 'utf8'));
const guildId = config.server.id;

async function api(route) {
	const res = await fetch(API + route, { headers: { Authorization: `Bot ${token}` } });

	if (res.status === 429) {
		const wait = Number(res.headers.get('retry-after') || 1) * 1000;
		await new Promise((r) => setTimeout(r, wait + 250));
		return api(route);
	}
	if (!res.ok) {
		throw new Error(`${route} -> ${res.status} ${JSON.stringify(await res.json()).slice(0, 200)}`);
	}
	return res.json();
}

/* Discord speichert Rollenfarben als Integer; 0 heisst "keine Farbe". */
function roleColor(role) {
	const value = role.colors?.primary_color ?? role.color;
	return value ? '#' + value.toString(16).padStart(6, '0') : null;
}

function avatarUrl(member) {
	const user = member.user;
	const ext = (hash) => (hash.startsWith('a_') ? 'gif' : 'png');

	if (member.avatar) {
		return `${CDN}/guilds/${guildId}/users/${user.id}/avatars/${member.avatar}.${ext(member.avatar)}?size=128`;
	}
	if (user.avatar) {
		return `${CDN}/avatars/${user.id}/${user.avatar}.${ext(user.avatar)}?size=128`;
	}
	const fallback = user.discriminator && user.discriminator !== '0'
		? Number(user.discriminator) % 5
		: Number((BigInt(user.id) >> 22n) % 6n);
	return `${CDN}/embed/avatars/${fallback}.png`;
}

async function allMembers() {
	const members = [];
	let after = '0';

	for (;;) {
		const page = await api(`/guilds/${guildId}/members?limit=1000&after=${after}`);
		members.push(...page);
		if (page.length < 1000) break;
		after = page[page.length - 1].user.id;
	}
	return members;
}

async function main() {
	console.log('Lade Rollen ...');
	const roles = await api(`/guilds/${guildId}/roles`);
	const byId = new Map(roles.map((r) => [r.id, r]));

	console.log('Lade Mitglieder ...');
	const members = await allMembers();
	console.log(`${members.length} Mitglieder geladen.`);

	const ranks = config.team.ranks.map((entry) => {
		const role = byId.get(entry.id);
		if (!role) console.warn(`  ! Rolle ${entry.id} (${entry.name}) existiert nicht auf dem Server`);

		const people = members
			.filter((m) => m.roles.includes(entry.id) && !m.user.bot)
			.map((m) => ({
				id: m.user.id,
				name: m.nick || m.user.global_name || m.user.username,
				avatar: avatarUrl(m),
			}))
			.sort((a, b) => a.name.localeCompare(b.name, 'de'));

		return {
			id: entry.id,
			name: role?.name || entry.name,
			color: entry.color || roleColor(role || {}),
			position: role?.position ?? -1,
			members: people,
		};
	});

	const out = {
		updated: new Date().toISOString(),
		ranks,
	};

	fs.writeFileSync(path.join(__dirname, 'public', 'team.json'), JSON.stringify(out, null, 2), 'utf8');

	const total = new Set(ranks.flatMap((r) => r.members.map((m) => m.id))).size;
	console.log(`\nteam.json geschrieben: ${ranks.length} Ranks, ${total} Teammitglieder.`);
	for (const rank of ranks) {
		console.log(`  ${rank.name.padEnd(34)} ${String(rank.members.length).padStart(3)}  ${rank.color || '-'}`);
	}
}

/*
 * Dauerbetrieb:  node update-team.js --watch 60
 * Jeder Durchlauf laedt alle Mitglieder des Servers, darum nicht unter 15 Sekunden -
 * sonst laeuft der Bot in Discords Rate-Limit.
 */
const watchArg = process.argv.indexOf('--watch');
const watch = watchArg !== -1;
const interval = Math.max(15, Number(process.argv[watchArg + 1]) || 60);

function explain(err) {
	console.error('\nFehler:', err.message);
	if (String(err.message).includes('403') || String(err.message).includes('50001')) {
		console.error('-> Der Bot ist nicht auf dem Server oder hat keine Rechte.');
	}
	if (String(err.message).includes('/members')) {
		console.error('-> Im Developer Portal unter Bot den "Server Members Intent" aktivieren.');
	}
}

if (watch) {
	console.log(`Watch-Modus: alle ${interval} Sekunden. Beenden mit Strg+C.\n`);

	const tick = async () => {
		try {
			await main();
		} catch (err) {
			explain(err); // im Dauerbetrieb weiterlaufen statt abbrechen
		}
		console.log(`\n--- naechster Durchlauf in ${interval}s ---\n`);
	};

	tick();
	setInterval(tick, interval * 1000);
} else {
	main().catch((err) => {
		explain(err);
		process.exit(1);
	});
}
