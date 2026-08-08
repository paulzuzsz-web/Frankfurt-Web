/*
 * Liefert die Teamliste live von Discord.
 *
 * Laeuft auf Netlify als Serverless Function unter /api/team.
 * Der Bot-Token steht als Umgebungsvariable in Netlify und wird nie an den Browser
 * geschickt - der Browser bekommt nur das fertige Ergebnis.
 *
 * Noetige Environment Variables in Netlify:
 *   DISCORD_TOKEN   Bot-Token
 *   GUILD_ID        1509593250359541770
 *   TEAM_CACHE_SECONDS  optional, Standard 30
 */

const API = 'https://discord.com/api/v10';
const CDN = 'https://cdn.discordapp.com';

const CACHE_SECONDS = Math.max(10, Number(process.env.TEAM_CACHE_SECONDS) || 30);
const MAX_RANKS = 200;

/* Bleibt zwischen Aufrufen erhalten, solange die Function warm ist. */
let cache = { key: '', at: 0, data: null };

const json = (status, body, cacheable) => ({
	statusCode: status,
	headers: {
		'Content-Type': 'application/json; charset=utf-8',
		'Cache-Control': cacheable ? `public, max-age=${CACHE_SECONDS}` : 'no-store',
	},
	body: JSON.stringify(body),
});

async function api(route, token) {
	const res = await fetch(API + route, { headers: { Authorization: `Bot ${token}` } });
	if (!res.ok) {
		const detail = await res.text();
		throw new Error(`${route} -> ${res.status} ${detail.slice(0, 200)}`);
	}
	return res.json();
}

function roleColor(role) {
	const value = role.colors?.primary_color ?? role.color;
	return value ? '#' + value.toString(16).padStart(6, '0') : null;
}

function avatarUrl(member, guildId) {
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

async function allMembers(guildId, token) {
	const members = [];
	let after = '0';

	for (;;) {
		const page = await api(`/guilds/${guildId}/members?limit=1000&after=${after}`, token);
		members.push(...page);
		if (page.length < 1000) break;
		after = page[page.length - 1].user.id;
	}
	return members;
}

async function buildTeam(rankIds, guildId, token) {
	const roles = await api(`/guilds/${guildId}/roles`, token);
	const byId = new Map(roles.map((r) => [r.id, r]));
	const members = await allMembers(guildId, token);

	const ranks = rankIds.map((id) => {
		const role = byId.get(id);
		const people = members
			.filter((m) => m.roles.includes(id) && !m.user.bot)
			.map((m) => ({
				id: m.user.id,
				name: m.nick || m.user.global_name || m.user.username,
				avatar: avatarUrl(m, guildId),
			}))
			.sort((a, b) => a.name.localeCompare(b.name, 'de'));

		return {
			id,
			name: role?.name || null,
			color: roleColor(role || {}),
			position: role?.position ?? -1,
			members: people,
		};
	});

	return { updated: new Date().toISOString(), ranks };
}

exports.handler = async (event) => {
	const token = process.env.DISCORD_TOKEN || process.env.TOKEN;
	const guildId = process.env.GUILD_ID;

	if (!token || !guildId) {
		return json(500, { error: 'DISCORD_TOKEN oder GUILD_ID fehlt in den Netlify Environment Variables.' });
	}
	if (event.httpMethod !== 'POST') {
		return json(405, { error: 'Nur POST.' });
	}

	/*
	 * Die Rank-IDs kommen aus der config.json im Browser, damit die Liste nur an einer
	 * Stelle gepflegt wird. Die Guild kommt fest aus der Umgebung, damit die Function
	 * nicht als Scraper fuer fremde Server missbraucht werden kann.
	 */
	let rankIds;
	try {
		rankIds = JSON.parse(event.body || '{}').ranks;
	} catch {
		return json(400, { error: 'Ungueltiger Body.' });
	}
	if (!Array.isArray(rankIds)) {
		return json(400, { error: 'ranks fehlt.' });
	}

	rankIds = rankIds.filter((id) => typeof id === 'string' && /^\d{5,25}$/.test(id)).slice(0, MAX_RANKS);
	if (!rankIds.length) {
		return json(400, { error: 'Keine gueltigen Rollen-IDs.' });
	}

	const key = rankIds.join(',');
	if (cache.key === key && Date.now() - cache.at < CACHE_SECONDS * 1000) {
		return json(200, { ...cache.data, cached: true }, true);
	}

	try {
		const data = await buildTeam(rankIds, guildId, token);
		cache = { key, at: Date.now(), data };
		return json(200, data, true);
	} catch (err) {
		/* Lieber die alten Daten als eine leere Liste. */
		if (cache.data) return json(200, { ...cache.data, stale: true }, false);
		return json(502, { error: String(err.message).slice(0, 300) });
	}
};
