# Anleitung: Kategorie `system` (Systemwerte per SSH)

> Gilt für diesen Fork ab **v1.2.0** (Netzwerk ab **v1.3.0**). Alle Werte werden pro Host
> in **einem einzigen SSH-Aufruf** geholt — deutlich weniger Last als einzelne `top`-Befehle.

## 1. Aktivieren

1. ioBroker-Admin → Adapter **linux-control** → Instanz-Einstellungen öffnen
2. Tab **Datenpunkte** → im Baum die Kategorie **`system`** aufklappen
3. Gewünschte Datenpunkte **anhaken** (Standard: alles aus — die Kategorie ist opt-in)
4. Speichern → die Instanz startet neu, die Werte erscheinen unter:

```
linux-control.0.<Hostname>.system.*
```

Soll ein einzelner Host bestimmte Punkte **nicht** liefern: im Tab Datenpunkte den Eintrag
per Drag & Drop in die **Blacklist** des Hosts ziehen (z. B. `system.cpu.temperature` beim VPS).
Das Abfrageintervall bestimmt wie immer die Spalte **Abfrageintervall** in der Hosts-Tabelle.

## 2. Die Datenpunkte

| Datenpunkt | Einheit | Bedeutung / Berechnung |
|---|---|---|
| `cpu.usedPercent` | % | CPU-Auslastung, echtes 1-Sekunden-Delta aus `/proc/stat` (nicht der träge Load) |
| `cpu.temperature` | °C | aus `/sys/class/thermal/…`; **fehlt der Sensor (z. B. VPS), wird der Punkt einfach weggelassen — kein Fehler** |
| `cpu.count` | | Anzahl CPU-Kerne (zum Einordnen des Load) |
| `load.avg1/avg5/avg15` | | Load Average 1/5/15 Minuten aus `/proc/loadavg` |
| `mem.total/used/available` | MB | aus `free -m`; `available` ist der ehrliche Wert („wie viel ist wirklich noch da") |
| `mem.usedPercent` | % | berechnet als `(total − available) / total` — direkt für die RAM-Kachel |
| `swap.total/used` | MB | aus `free -m` |
| `swap.usedPercent` | % | 0 %, wenn kein Swap eingerichtet ist |
| `disk.size/used/available` | GB | aus `df -mP <Mountpunkt>` (POSIX-Format = locale-fest) |
| `disk.usedPercent` | % | berechnet als `used / (used + available)` |
| `net.interface` | | aktive Schnittstelle, automatisch erkannt (Default-Route, z. B. `eth0`) |
| `net.rxRate` / `net.txRate` | KB/s | **Download / Upload**, 1-Sekunden-Messung pro Abfrage (Schnappschuss, kein Dauer-Durchschnitt) |
| `net.rxTotal` / `net.txTotal` | GB | Gesamt-Traffic **seit dem letzten Boot** (praktisch bei VPS-Traffic-Limits) |
| `uptime.seconds` | sec | Laufzeit als Zahl → in Blockly/VIS beliebig formatierbar |
| `uptime.text` | | fertiger Text aus `uptime -p`, z. B. `1 day, 10 hours, 17 minutes` (englisch) |
| `uptime.textLocal` | | Laufzeit-Text in der **ioBroker-Systemsprache**, z. B. `1 Tag, 22 Stunden, 24 Minuten` — aus den Sekunden berechnet (ab v1.4.0) |

## 3. Disk-Mountpunkt ermitteln und eintragen

Die Spalte **„Disk Mount"** in der Hosts-Tabelle bestimmt, **welches Dateisystem** überwacht wird.
Leer lassen = `/` (Wurzel-Dateisystem) — das passt für die meisten Fälle (Pi-SD-Karte, VPS-Systemplatte).

**So findest du den richtigen Mountpunkt** — per SSH auf dem Host:

```bash
df -h
```

Beispielausgabe (Raspberry Pi mit zusätzlicher SSD):

```
Dateisystem    Größe Benutzt Verf. Verw% Eingehängt auf
/dev/root        29G     12G   16G   43% /
/dev/sda1       458G    213G  222G   49% /mnt/ssd
```

- Wurzel-System überwachen → **Disk Mount leer lassen** oder `/` eintragen
- Die SSD überwachen → `/mnt/ssd` eintragen (die Spalte **„Eingehängt auf"**, nicht `/dev/sda1`!)

Alternativ zeigt `lsblk -f` alle Platten/Partitionen samt Mountpunkten als Baum.

> **Prüfen, ob der Wert stimmt:** `df -mP /mnt/ssd` muss genau **eine** Datenzeile liefern.
> Ist der Mountpunkt falsch, schreibt der Adapter eine Warnung ins Log:
> `no disk info for mount '…' -> check the configured mountpoint` — dann Tippfehler/Pfad prüfen.

## 4. Verwendung in VIS / Blockly

Die IDs folgen dem Schema `linux-control.0.<Hostname>.system.<Punkt>` (Leerzeichen im Hostnamen → `_`).

- **VIS-Binding:** `{linux-control.0.MeinPi.system.cpu.usedPercent}` — Prozente kommen fertig
  berechnet mit einer Nachkommastelle, kein Umrechnen mehr nötig
- **Blockly:** Trigger auf z. B. `system.disk.usedPercent` > 90 → Warnmeldung
- Die Anzahl offener Updates liefert weiterhin die eingebaute Kategorie `updates` → `newPackages`

## 5. Fehlersuche

| Symptom | Ursache / Lösung |
|---|---|
| `cpu.temperature` fehlt | Host hat keinen Thermal-Sensor (typisch: virtualisierter VPS). Kein Fehler — Punkt ggf. beim Host blacklisten |
| Log-Warnung `no disk info for mount` | Mountpunkt in der Hosts-Tabelle prüfen (`df -h` auf dem Host, Abschnitt 3) |
| `net.*` bleibt leer | `/proc/net/dev` nicht verfügbar (exotische Container) oder keine Default-Route — `ip route` auf dem Host prüfen |
| Werte aktualisieren sich nicht | Abfrageintervall des Hosts prüfen (0 = Polling deaktiviert) |
| Alles leer | Kategorie `system` im Datenpunkte-Baum angehakt? (opt-in!) |

## 6. Technischer Hintergrund (für später)

Der Adapter schickt pro Abfrage **ein** kombiniertes Kommando (`main.js` → `systemInfo()`):
CPU- und Netzwerk-Messung teilen sich dieselbe 1-Sekunden-Wartezeit (`/proc/stat` und
`/proc/net/dev` werden davor und danach gelesen). Alle Ausgaben sind mit `LC_ALL=C`
locale-fest und werden als `marker|wert`-Zeilen in `parseSystemInfo()` geparst.
Getestet wird das per Mock-Harness, der die Funktionen direkt aus `main.js` extrahiert
(siehe Commits `5ec6e7a`, `9c38f37`).
