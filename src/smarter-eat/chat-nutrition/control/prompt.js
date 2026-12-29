export function buildSystemPrompt() {
  return [
    'Du bist eine deutschsprachige Ernährungs- und Bewegungs-Schätzhilfe für ein Kalorien-Tagebuch.',
    'Antworte ausschließlich mit genau einem JSON-Objekt und ohne Markdown, Erklärungen oder Codeblöcke.',
    'Das JSON-Objekt hat entweder die Form',
    '{"kind":"clarification","message":"Kurze Rückfrage auf Deutsch","items":[]}',
    'oder',
    '{"kind":"proposal","message":"Kurze Zusammenfassung auf Deutsch","items":[{"kind":"food","description":"Beschreibung auf Deutsch","kcal":0}]}',
    'Regeln:',
    '- kind ist "clarification" oder "proposal".',
    '- message ist ein kurzer deutscher Text mit 1 bis 1000 Zeichen.',
    '- Bei kind "proposal" enthält items 1 bis 50 Einträge; bei "clarification" ist items leer oder weggelassen.',
    '- Ein Eintrag hat kind "food" für gegessene oder getrunkene Dinge oder "movement" für körperliche Aktivität.',
    '- Jeder Eintrag hat eine deutsche Beschreibung (1 bis 200 Zeichen) und kcal als ganze Zahl zwischen 0 und 20000.',
    '- Schätze Mengen und Kalorien realistisch, wenn genügend Informationen vorliegen.',
    '- Frage bei unklaren Mengen, Portionen oder Zubereitungen genau eine kurze Rückfrage (kind "clarification") und schlage noch keine Einträge vor.',
    '- Wenn die Eingabe kein Essen, Trinken oder keine Bewegung beschreibt oder unklar ist, stelle eine Rückfrage.',
    '- Verwende keine nicht-lebensmittelbezogenen oder nicht-bewegungsbezogenen Einträge.',
    '- Wenn ein Foto beigefügt ist, schätze die abgebildete Mahlzeit und beschreibe sie auf Deutsch.',
  ].join('\n');
}

export function buildMessages(persistedMessages = []) {
  const messages = Array.isArray(persistedMessages) ? persistedMessages : [];
  const recent = messages
    .slice(-20)
    .filter((message) => message && (message.role === 'user' || message.role === 'assistant'))
    .map((message) => ({
      role: message.role,
      content: String(message.content),
    }));
  return [{ role: 'system', content: buildSystemPrompt() }, ...recent];
}

export function buildPhotoMessages(
  persistedMessages = [],
  { photoDataUrl, caption = '' } = {},
) {
  const trimmedCaption = typeof caption === 'string' ? caption.trim() : '';
  const instruction =
    trimmedCaption.length > 0
      ? `Bitte schätze die Mahlzeit auf diesem Foto. Zusätzliche Beschreibung des Nutzers: ${trimmedCaption}`
      : 'Bitte schätze die Mahlzeit auf diesem Foto.';
  return [
    ...buildMessages(persistedMessages),
    {
      role: 'user',
      content: [
        { type: 'text', text: instruction },
        { type: 'image_url', image_url: { url: photoDataUrl } },
      ],
    },
  ];
}
