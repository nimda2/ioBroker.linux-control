'use strict';

// Tote Leitung (keine Antwort, kein Reset): der wartende Befehl muss zurückkommen und die nächste Abfrage neu verbinden.
// Läuft gegen einen SSH-Server auf 127.0.0.1 hinter einer Weiche, die auf Zuruf alles verschluckt. Dauer etwa 90 s.
const assert = require('assert');
const net = require('net');
const crypto = require('crypto');
const Module = require('module');
const { Server } = require('ssh2');

const ladeAdapter = () => {
	const orig = Module._load;
	Module._load = function (name, ...rest) {
		if (name !== '@iobroker/adapter-core') return orig.call(this, name, ...rest);
		return { Adapter: class { constructor() { this.log = { info() { }, warn() { }, error() { }, debug() { } }; } on() { } } };
	};
	try {
		const a = require('../main.js')({});
		a.getPassword = async () => 'x';
		a.debugHandling = () => { };
		a.errorHandling = () => { };
		return a;
	} finally {
		Module._load = orig;
	}
};

const hoere = (server) => new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port)));
const hoechstens = (ms, p) => Promise.race([p, new Promise(r => setTimeout(() => r('HÄNGT'), ms))]);

describe('SSH bei toter Leitung', function () {
	this.timeout(150000);
	const offen = [];
	let adapter, sshPort;

	const weiche = async () => {
		const leitungen = [];
		const server = net.createServer(vorn => {
			const hinten = net.connect(sshPort, '127.0.0.1');
			const leitung = { tot: false };
			leitungen.push(leitung);
			offen.push(vorn, hinten);
			vorn.on('data', d => leitung.tot || hinten.write(d));
			hinten.on('data', d => leitung.tot || vorn.write(d));
			vorn.on('error', () => { });
			hinten.on('error', () => { });
		});
		offen.push(server);
		return { port: await hoere(server), kappen: () => leitungen.forEach(l => (l.tot = true)), reissen: () => offen.forEach(o => o.destroy && o.destroy()) };
	};
	const host = (name, port) => ({ name, ip: '127.0.0.1', port, user: 'u', timeout: '5' });

	before(async () => {
		const key = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'pkcs1', format: 'pem' } }).privateKey;
		const ssh = new Server({ hostKeys: [key] }, client => {
			client.on('error', () => { });
			client.on('authentication', c => c.accept());
			client.on('ready', () => client.on('session', annehmen => annehmen().on('exec', (ja, nein, info) => {
				const s = ja();
				const fertig = () => { s.write('ok\n'); s.exit(0); s.end(); };
				info.command === 'lang' ? setTimeout(fertig, 75000) : fertig();
			})));
		});
		offen.push(ssh);
		sshPort = await hoere(ssh);
		adapter = ladeAdapter();
	});

	after(() => offen.forEach(o => (o.destroy ? o.destroy() : o.close())));

	it('hängender Befehl kommt zurück und liefert keinen leeren Wert, ein langer Befehl überlebt', async () => {
		const kaputt = await weiche(), heil = await weiche();
		const h1 = host('Tot', kaputt.port), h2 = host('Lang', heil.port);
		const c1 = await adapter.getConnection(h1), c2 = await adapter.getConnection(h2);
		assert.strictEqual(await adapter.sendCommand(c1, h1, 'schnell', 't'), 'ok');

		kaputt.kappen();
		const [tot, lang] = await Promise.all([
			hoechstens(80000, adapter.sendCommand(c1, h1, 'schnell', 't')),
			hoechstens(100000, adapter.sendCommand(c2, h2, 'lang', 't'))
		]);
		assert.strictEqual(tot, undefined, 'toter Befehl: ' + JSON.stringify(tot));
		assert.strictEqual(lang, 'ok', 'langer Befehl: ' + JSON.stringify(lang));

		const neu = await adapter.getConnection(h1);
		assert.notStrictEqual(neu, c1);
		assert.strictEqual(await adapter.sendCommand(neu, h1, 'schnell', 't'), 'ok');
	});

	it('reißt die Leitung mitten im Befehl ab, kommt kein leerer Wert heraus', async () => {
		const w = await weiche(), h = host('Riss', w.port);
		const c = await adapter.getConnection(h);
		const lauf = adapter.sendCommand(c, h, 'lang', 't');
		setTimeout(w.reissen, 500);
		const ergebnis = await hoechstens(10000, lauf);
		assert.strictEqual(ergebnis, undefined, JSON.stringify(ergebnis));
	});

	it('„Aktualisieren“ startet keine zweite Dauerschleife, Beenden räumt auf', async () => {
		let laeufe = 0;
		adapter.schedule('h', () => laeufe++, 30);
		adapter.schedule('h', () => laeufe++, 30);
		await new Promise(r => setTimeout(r, 150));
		assert.strictEqual(laeufe, 1);
		adapter.schedule('h', () => laeufe++, 30);
		adapter.onUnload(() => { });
		await new Promise(r => setTimeout(r, 100));
		assert.strictEqual(laeufe, 1);
	});
});
