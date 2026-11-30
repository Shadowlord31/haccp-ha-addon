# Changelog

## 0.1.0

- Phase 1 (Admin): Bereiche, Listen und Felder anlegen, sortieren, kopieren und deaktivieren. Feldtypen: Temperatur manuell, Temperatur aus HA, Auswahl, Checkliste, Freitext, Tabelle.
- Mitarbeiternamen, Admin-PIN (gehasht, mit Versuchsbremse), Tageswechsel und Ruhetage pflegen. HA-Sensorsuche mit aktuellem Wert.
- Datenbank-Migrationen (Schema 3). Alle Änderungen landen im nur anhängbaren `audit_log`.
- Tablet-Oberfläche mit Reitern für Bereiche, Statistik und Admin.


## 0.0.1

- Phase 0 (Gerüst): Ingress-Server mit Zugriffsbeschränkung auf 172.30.32.2, SQLite in `/data`, HA-Client für `http://supervisor/core/api/`, Entwicklungsmodus mit simulierten Sensoren, Statusseite und Tests mit `node --test`.
