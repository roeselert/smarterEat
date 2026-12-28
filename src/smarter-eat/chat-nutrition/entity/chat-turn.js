const TURN_STATUSES = Object.freeze(['pending', 'answered', 'failed', 'manual', 'dismissed']);
const ERROR_KINDS = Object.freeze([
  'unconfigured',
  'offline',
  'network',
  'timeout',
  'http',
  'unauthorized',
  'invalid_response',
]);

function turnError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

export class ChatTurn {
  constructor({
    id = null,
    userMessageId,
    assistantMessageId = null,
    targetDate,
    status = 'pending',
    errorKind = null,
    errorStatus = null,
    createdAt = null,
    updatedAt = null,
  } = {}) {
    if (typeof targetDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
      throw turnError('INVALID_DATE', 'Ungültiges Zieldatum.');
    }
    if (!TURN_STATUSES.includes(status)) {
      throw turnError('CHAT_TURN_UNRESOLVED', 'Ungültiger Turn-Status.');
    }
    if (errorKind !== null && !ERROR_KINDS.includes(errorKind)) {
      throw turnError('INFERENCE_INVALID_RESPONSE', 'Ungültiger Fehlertyp.');
    }
    this.id = id === null || id === undefined ? null : Number(id);
    this.userMessageId =
      userMessageId === null || userMessageId === undefined
        ? null
        : Number(userMessageId);
    this.assistantMessageId =
      assistantMessageId === null || assistantMessageId === undefined
        ? null
        : Number(assistantMessageId);
    this.targetDate = targetDate;
    this.status = status;
    this.errorKind = errorKind;
    this.errorStatus = errorStatus === undefined ? null : errorStatus;
    this.createdAt = createdAt;
    this.updatedAt = updatedAt;
    Object.freeze(this);
  }

  isPending() {
    return this.status === 'pending';
  }

  isAnswered() {
    return this.status === 'answered';
  }

  isFailed() {
    return this.status === 'failed';
  }

  isManual() {
    return this.status === 'manual';
  }

  isDismissed() {
    return this.status === 'dismissed';
  }

  isUnresolved() {
    return this.status === 'pending' || this.status === 'failed';
  }

  canRetry() {
    return (
      this.userMessageId !== null &&
      (this.status === 'failed' || this.status === 'dismissed')
    );
  }

  static fromRow(row) {
    return new ChatTurn({
      id: row.id,
      userMessageId: row.user_message_id,
      assistantMessageId: row.assistant_message_id,
      targetDate: row.target_date,
      status: row.status,
      errorKind: row.error_kind,
      errorStatus: row.error_status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });
  }
}

export { TURN_STATUSES, ERROR_KINDS };

export default ChatTurn;
