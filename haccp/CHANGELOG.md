# Changelog

## 0.8.0

- Admin: Bereiche, Module, Felder und Mitarbeiter lassen sich jetzt endgültig löschen (Knopf "Löschen" mit Rückfrage), zusätzlich zum Deaktivieren.
- Schutz der Nachweise: Module mit Einträgen oder abgeschlossenen Tagen, Felder mit Einträgen sowie Bereiche mit Modulen oder PDF-Exporten lassen sich nicht löschen, sondern nur deaktivieren (Hinweis in der Oberfläche). Mitarbeiter lassen sich immer löschen, gespeicherte Einträge behalten den Namen.
- Jedes Löschen wird im Änderungsprotokoll festgehalten.

## 0.7.0

- Konzept Module: Eine Tagesliste besteht aus Modulen (Titel plus eigene Felder). Admin: anlegen, umbenennen, kopieren, sortieren, deaktivieren. Neue und geänderte Module erscheinen heute sofort, solange der Tag noch keine Einträge hat.
- Neuer Feldtyp "Zahl mit Sollwert": Der Sollwert ist nur ein Hinweis, jeder Wert lässt sich eintragen. Werte unter Soll erscheinen rot, im PDF ("UNTER SOLL", Zähler in der Übersicht) und in der Statistik (Tabelle "Unter Soll", Soll-Linie im Diagramm). Optionale Bemerkung je Feld. Admin-Schalter "Korrekturmaßnahme verlangen" je Feld, Standard aus; nur wenn er an ist, verlangt der Tagesabschluss bei Wert unter Soll eine Maßnahme.
- Admin: Messzeiten und Ruhetage werden zeilenweise statt als Textblock bearbeitet. Oberfläche spricht von "Modulen".
- Tagesliste: Fortschritt je Modul, Zahlentastatur bei Zahlenfeldern.

## 0.6.0

- Neue Oberfläche: dunkles Design passend zu Home Assistant, Tablet zuerst (größere Abstände und Touch-Flächen, Feldkarten mit grünem/rotem Rand für erledigt/Abweichung).
- Stylesheet neu aufgebaut: doppelte Regeln entfernt, Feldkarten (`.fcard`) und Eingabefelder getrennt (`.field` entfällt).

## 0.5.1

- Fehlerbehebung: In der Tagesliste erschien "nullnullnull". Alle Oberflächen-Bausteine laufen jetzt über den zentralen Helfer `add`, der leere Werte auslässt (mit Test).
- Admin: Spalten von Tabellenfeldern, Antworten und Checklistenzeilen werden als Eingabezeilen bearbeitet (Verschieben, Löschen, "+"-Knopf). Typ als deutsches Auswahlfeld, "Abweichung" als Häkchen je Antwort. Vorhandene Spalten- und Zeilen-Schlüssel bleiben erhalten.
- Neue oder geänderte Felder erscheinen heute sofort, solange der Tag noch keine Einträge hat.

## 0.5.0

- Phase 5 (Statistik): Auswertung nach Zeitraum und Bereich mit Abschlussquote, zu spät abgeschlossenen, offenen und fehlenden Tagen, Temperaturverläufen mit Grenzlinien (Chart.js lokal, ohne CDN) und Abweichungen je Kontrollpunkt.
- Fehlerbehebung: Der Start in Version 0.4.0 brach ab, weil das Datenverzeichnis nicht an die App übergeben wurde.

## 0.4.0

- Phase 4 (PDF und NAS): Zwischenexport als PDF für einen frei gewählten Zeitraum je Bereich, mit Download im Admin. Das PDF zeigt Werte mit Name, Zeit, Nachtrag, Abweichungen samt Maßnahme, Korrekturen mit altem und neuem Wert sowie nicht abgeschlossene und fehlende Tage.
- Monatsexport: am Monatsersten wird der Vormonat je Bereich automatisch erzeugt, auch nachgeholt, wenn das Add-on gestoppt war.
- Optionaler NAS-Export nach /share/haccp/JJJJ/MM/ (Markerdatei .haccp-ziel nötig, kein Überschreiben, stündlicher neuer Versuch, "Ziel prüfen"). Bei Fehlern wird das Event haccp_export_fehler ausgelöst. PDFs bleiben immer unter /data herunterladbar.

## 0.3.0

- Phase 3 (Sensoren und Tabelle): Messzeiten für HA-Sensoren werden jede Minute geprüft und automatisch erfasst. Ist der Sensor nicht erreichbar oder die Messzeit länger als 30 Minuten verpasst, steht dort "Ausfall".
- "Jetzt abrufen" liest den Sensor sofort, bei Ausfall kann der Wert manuell nachgetragen werden (Quelle "manuell"). Automatische Werte sind nicht überschreibbar, nur kommentierbar.
- Tabellenfelder mit Zeilen und Spalten (Text, Zahl, Datum, Uhrzeit, Auswahl) in der Tagesliste.

## 0.2.0

- Phase 2 (Tagesliste): Tagesansicht je Bereich mit Fortschritt, Antwort-Buttons, Zahlenfeld für Temperaturen und Freitext. Jede Eingabe wird sofort gespeichert; bei fehlender Verbindung wartet sie in einer Warteschlange im Browser und wird nachgereicht.
- Abweichungen verlangen eine Korrekturmaßnahme als Text. Tagesabschluss prüft Pflichtfelder, verlangt den Namen und sperrt die Liste.
- Offene Tage und Tage ohne Eintrag werden angezeigt, späte Eingaben tragen "Nachtrag" mit echter Uhrzeit. Ruhetage zählen nicht als fehlend.
- "Heute neu aufbauen" übernimmt Vorlagenänderungen und behält Werte. Änderungen an Vorlagen gelten sonst erst ab dem nächsten Tag.
- Korrekturen abgeschlossener Tage nur durch den Admin mit Begründung; alter und neuer Wert bleiben erhalten.
- Events an Home Assistant: haccp_abweichung und haccp_abschluss.

## 0.1.0

- Phase 1 (Admin): Bereiche, Listen und Felder anlegen, sortieren, kopieren und deaktivieren. Feldtypen: Temperatur manuell, Temperatur aus HA, Auswahl, Checkliste, Freitext, Tabelle.
- Mitarbeiternamen, Admin-PIN (gehasht, mit Versuchsbremse), Tageswechsel und Ruhetage pflegen. HA-Sensorsuche mit aktuellem Wert.
- Datenbank-Migrationen (Schema 3). Alle Änderungen landen im nur anhängbaren `audit_log`.
- Tablet-Oberfläche mit Reitern für Bereiche, Statistik und Admin.


## 0.0.1

- Phase 0 (Gerüst): Ingress-Server mit Zugriffsbeschränkung auf 172.30.32.2, SQLite in `/data`, HA-Client für `http://supervisor/core/api/`, Entwicklungsmodus mit simulierten Sensoren, Statusseite und Tests mit `node --test`.
