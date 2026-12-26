function messageError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

export class ChatMessage {
  constructor({ id = null, role, content, createdAt = null } = {}) {
    if (role !== 'user' && role !== 'assistant') {
      throw messageError('INVALID_MESSAGE', 'Ungültige Nachrichtenrolle.');
    }
    if (typeof content !== 'string') {
      throw messageError('INVALID_MESSAGE', 'Ungültige Nachricht.');
    }
    const trimmed = content.trim();
    if (trimmed.length < 1 || trimmed.length > 10000) {
      throw messageError('INVALID_MESSAGE', 'Ungültige Nachricht.');
    }
    this.id = id === null || id === undefined ? null : Number(id);
    this.role = role;
    this.content = trimmed;
    this.createdAt = createdAt;
    Object.freeze(this);
  }

  static fromRow(row) {
    return new ChatMessage({
      id: row.id,
      role: row.role,
      content: row.content,
      createdAt: row.created_at,
    });
  }
}

export default ChatMessage;
