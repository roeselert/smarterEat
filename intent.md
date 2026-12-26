Vision:
Ein System zum Tracking der persönlichen Kalorien aufnahmen.

Use Cases:
- Der User beschreibt such sich genommene Gerichte und Snacks
- Eingabe über ein Chat-Interface
- Offene Fragen werden per Rückfrage geklärt
- Es wird ein Protokoll pro Tag erstellt
- Es folgt ein täglicher Abgleich von Aufnahme und Verbrauch
- Kalorien verbrauch wird berechnet Grundumsatz + Bewegung
- Anzeige des heutigen Tages inkl. Ampel mit Rest-Budget
- Anzeige der zurückliegenden Tage

Tech:
- PWA nur mit JS, HTML und CSS
- Daten werden nur lokal gespeichert (pglite)
- Huggingface ist default inference provider
- URL, Token und Model werden ebenfalls lokal gespeichert
- Aufruf direkt aus dem Browser