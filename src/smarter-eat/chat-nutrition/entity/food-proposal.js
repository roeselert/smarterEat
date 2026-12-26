const PROPOSAL_STATUSES = Object.freeze(['pending', 'confirmed', 'discarded']);

export class FoodProposal {
  constructor({
    id = null,
    turnId,
    status = 'pending',
    createdAt = null,
    resolvedAt = null,
  } = {}) {
    if (!PROPOSAL_STATUSES.includes(status)) {
      const error = new Error('Ungültiger Vorschlagsstatus.');
      error.code = 'PROPOSAL_NOT_FOUND';
      throw error;
    }
    this.id = id === null || id === undefined ? null : Number(id);
    this.turnId = Number(turnId);
    this.status = status;
    this.createdAt = createdAt;
    this.resolvedAt = resolvedAt;
    Object.freeze(this);
  }

  isPending() {
    return this.status === 'pending';
  }

  isResolved() {
    return this.status === 'confirmed' || this.status === 'discarded';
  }

  static fromRow(row) {
    return new FoodProposal({
      id: row.id,
      turnId: row.turn_id,
      status: row.status,
      createdAt: row.created_at,
      resolvedAt: row.resolved_at,
    });
  }
}

export default FoodProposal;
