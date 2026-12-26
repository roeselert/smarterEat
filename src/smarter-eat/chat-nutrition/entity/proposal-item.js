function proposalItemError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

export class ProposalItem {
  constructor({
    id = null,
    proposalId = null,
    kind,
    description,
    kcal,
    position = 0,
  } = {}) {
    if (kind !== 'food' && kind !== 'movement') {
      throw proposalItemError('INVALID_ENTRY_KIND', 'Bitte wähle Essen oder Bewegung.');
    }
    if (typeof description !== 'string') {
      throw proposalItemError('INVALID_DESCRIPTION', 'Ungültige Beschreibung.');
    }
    const trimmed = description.trim();
    if (trimmed.length < 1 || trimmed.length > 200) {
      throw proposalItemError('INVALID_DESCRIPTION', 'Ungültige Beschreibung.');
    }
    let parsedKcal;
    if (typeof kcal === 'number') {
      parsedKcal = kcal;
    } else if (typeof kcal === 'string') {
      const trimmedKcal = kcal.trim();
      if (trimmedKcal === '' || !/^[+-]?\d+$/.test(trimmedKcal)) {
        throw proposalItemError('INVALID_KCAL', 'Ungültige Kalorienangabe.');
      }
      parsedKcal = Number.parseInt(trimmedKcal, 10);
    } else {
      throw proposalItemError('INVALID_KCAL', 'Ungültige Kalorienangabe.');
    }
    if (!Number.isInteger(parsedKcal) || parsedKcal < 0 || parsedKcal > 20000) {
      throw proposalItemError('INVALID_KCAL', 'Ungültige Kalorienangabe.');
    }
    if (!Number.isInteger(position) || position < 0) {
      throw proposalItemError('INVALID_ITEMS', 'Ungültige Position.');
    }
    this.id = id === null || id === undefined ? null : Number(id);
    this.proposalId =
      proposalId === null || proposalId === undefined ? null : Number(proposalId);
    this.kind = kind;
    this.description = trimmed;
    this.kcal = parsedKcal;
    this.position = position;
    Object.freeze(this);
  }

  static fromRow(row) {
    return new ProposalItem({
      id: row.id,
      proposalId: row.proposal_id,
      kind: row.kind,
      description: row.description,
      kcal: row.kcal,
      position: row.position,
    });
  }
}

export default ProposalItem;
