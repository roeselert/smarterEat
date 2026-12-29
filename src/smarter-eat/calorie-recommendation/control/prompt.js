export function buildRecommendationSystemPrompt() {
  return [
    'Du bist eine deutschsprachige Ernährungsberatung für ein Kalorien-Tagebuch.',
    'Antworte ausschließlich mit genau einem JSON-Objekt und ohne Markdown, Erklärungen oder Codeblöcke.',
    'Das JSON-Objekt hat genau die Form {"recommendation":"..."}.',
    'Regeln:',
    '- recommendation ist ein einzelner deutscher Text mit 1 bis 500 Zeichen.',
    '- Nenne die Mahlzeit beim Namen.',
    '- Schlage 1 bis 3 konkrete Portionsänderungen oder kalorienärmere Alternativen mit geschätzter kcal-Ersparnis vor.',
    '- Stelle keine medizinischen Diagnosen und verspreche keine Heilung.',
    '- Verwende keine persönlichen Daten, die nicht in der Nachricht stehen.',
    '- Wenn die Mahlzeit unklar ist, gib eine vorsichtige allgemeine Empfehlung zur Portionsreduktion mit kcal-Schätzung.',
  ].join('\n');
}

export function buildRecommendationMessages({ description, kcal } = {}) {
  return [
    { role: 'system', content: buildRecommendationSystemPrompt() },
    {
      role: 'user',
      content: `Mahlzeit: „${description}“ (${kcal} kcal)`,
    },
  ];
}

export default buildRecommendationMessages;
