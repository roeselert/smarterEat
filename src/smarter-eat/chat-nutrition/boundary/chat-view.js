import {
  chatErrorMessage,
  createManualFallbackForm,
  turnFailureMessage,
} from './manual-fallback-form.js';
import { preparePhotoFile } from './photo-input.js';

const PHOTO_NOTE_TEXT =
  'Das Foto wird an den in den Einstellungen konfigurierten KI-Anbieter gesendet und nicht lokal gespeichert. Das Modell muss Bilder unterstützen.';

function isOnlineNow() {
  return globalThis.navigator?.onLine !== false;
}

function createLabeledControl(labelText, control) {
  const wrapper = document.createElement('div');
  wrapper.className = 'field';
  const label = document.createElement('label');
  label.textContent = labelText;
  if (control.id) {
    label.htmlFor = control.id;
  }
  wrapper.append(label, control);
  return wrapper;
}

let chatCounter = 0;

export function mountChatView(
  container,
  { chatConversation, onDayChanged = async () => {} } = {},
) {
  let disposed = false;
  let state = null;
  let busy = false;
  let pendingPhotoDataUrl = null;
  const drafts = new Map();
  chatCounter += 1;
  const suffix = String(chatCounter);

  const section = document.createElement('section');
  section.className = 'chat-view';
  section.dataset.testid = 'chat-view';

  const header = document.createElement('div');
  header.className = 'chat-header';

  const heading = document.createElement('h3');
  heading.textContent = 'KI-Chat';

  const clearButton = document.createElement('button');
  clearButton.type = 'button';
  clearButton.className = 'chat-clear';
  clearButton.textContent = 'Chat-Verlauf löschen';
  clearButton.dataset.testid = 'chat-clear-history';
  clearButton.disabled = true;
  header.append(heading, clearButton);

  const unavailableNotice = document.createElement('p');
  unavailableNotice.className = 'notice';
  unavailableNotice.dataset.testid = 'ai-unavailable';
  unavailableNotice.setAttribute('role', 'status');
  unavailableNotice.hidden = true;

  const messagesHost = document.createElement('div');
  messagesHost.className = 'chat-messages';
  messagesHost.dataset.testid = 'chat-messages';
  messagesHost.setAttribute('aria-live', 'polite');

  const failureHost = document.createElement('div');
  failureHost.className = 'chat-failure-host';
  const unavailableHost = document.createElement('div');
  unavailableHost.className = 'chat-unavailable-host';
  const proposalHost = document.createElement('div');
  proposalHost.className = 'proposal-host';

  const chatError = document.createElement('p');
  chatError.className = 'error';
  chatError.dataset.testid = 'chat-error';
  chatError.setAttribute('role', 'alert');

  const chatForm = document.createElement('form');
  chatForm.className = 'chat-form';
  chatForm.dataset.testid = 'chat-form';
  chatForm.noValidate = true;

  const chatInput = document.createElement('textarea');
  chatInput.id = `chat-input-${suffix}`;
  chatInput.rows = 2;
  chatInput.dataset.testid = 'chat-input';
  chatInput.placeholder = 'Beschreibe, was du gegessen oder getan hast …';

  const sendButton = document.createElement('button');
  sendButton.type = 'submit';
  sendButton.textContent = 'Senden';
  sendButton.dataset.testid = 'chat-send';

  const photoSelectButton = document.createElement('button');
  photoSelectButton.type = 'button';
  photoSelectButton.className = 'secondary';
  photoSelectButton.textContent = 'Foto hinzufügen';
  photoSelectButton.dataset.testid = 'chat-photo-select';

  const photoInput = document.createElement('input');
  photoInput.id = `chat-photo-input-${suffix}`;
  photoInput.type = 'file';
  photoInput.accept = 'image/*';
  photoInput.setAttribute('capture', 'environment');
  photoInput.dataset.testid = 'chat-photo-input';
  photoInput.hidden = true;
  photoSelectButton.setAttribute('aria-controls', photoInput.id);

  const photoControls = document.createElement('div');
  photoControls.className = 'chat-photo-controls';
  photoControls.append(photoSelectButton, photoInput);

  const photoPreview = document.createElement('div');
  photoPreview.className = 'chat-photo-preview';
  photoPreview.dataset.testid = 'chat-photo-preview';
  photoPreview.hidden = true;

  const photoImage = document.createElement('img');
  photoImage.className = 'chat-photo-image';
  photoImage.dataset.testid = 'chat-photo-image';
  photoImage.alt = 'Vorschau des ausgewählten Fotos';

  const photoNote = document.createElement('p');
  photoNote.className = 'chat-photo-note';
  photoNote.dataset.testid = 'chat-photo-note';
  photoNote.textContent = PHOTO_NOTE_TEXT;

  const photoStatus = document.createElement('p');
  photoStatus.className = 'chat-photo-status';
  photoStatus.dataset.testid = 'chat-photo-status';
  photoStatus.setAttribute('role', 'status');

  const photoActionButtons = document.createElement('div');
  photoActionButtons.className = 'form-actions';

  const photoSendButton = document.createElement('button');
  photoSendButton.type = 'button';
  photoSendButton.textContent = 'Foto senden';
  photoSendButton.dataset.testid = 'chat-photo-send';

  const photoRemoveButton = document.createElement('button');
  photoRemoveButton.type = 'button';
  photoRemoveButton.className = 'secondary';
  photoRemoveButton.textContent = 'Foto entfernen';
  photoRemoveButton.dataset.testid = 'chat-photo-remove';

  photoActionButtons.append(photoSendButton, photoRemoveButton);
  photoPreview.append(photoImage, photoNote, photoStatus, photoActionButtons);

  chatForm.append(
    createLabeledControl('Nachricht', chatInput),
    photoControls,
    sendButton,
  );

  section.append(
    header,
    unavailableNotice,
    messagesHost,
    failureHost,
    proposalHost,
    unavailableHost,
    chatError,
    photoPreview,
    chatForm,
  );
  container.replaceChildren(section);
  updateChatControls();

  function clearChatError() {
    chatError.textContent = '';
  }

  function setChatError(message) {
    chatError.textContent = message;
  }

  function clearPhotoStatus() {
    photoStatus.textContent = '';
  }

  function setPhotoStatus(message) {
    photoStatus.textContent = message;
  }

  function renderPhotoPreview() {
    if (pendingPhotoDataUrl) {
      photoImage.src = pendingPhotoDataUrl;
      photoPreview.hidden = false;
    } else {
      photoImage.removeAttribute('src');
      photoPreview.hidden = true;
    }
    updateChatControls();
  }

  async function notifyDayChanged() {
    try {
      await onDayChanged();
    } catch {
      /* Die Tagesansicht lädt beim nächsten Rendern den aktuellen Stand. */
    }
  }

  function isLatestTurnPending() {
    return (
      state?.latestTurnStatus === 'pending' || state?.latestTurn?.status === 'pending'
    );
  }

  function updateChatControls() {
    const canInteract = Boolean(state && state.canSend && !busy && !disposed);
    chatInput.disabled = !canInteract;
    sendButton.disabled = !canInteract || Boolean(pendingPhotoDataUrl);
    photoSelectButton.disabled = !canInteract;
    photoInput.disabled = !canInteract;
    photoSendButton.disabled = !canInteract || !pendingPhotoDataUrl;
    photoRemoveButton.disabled = disposed || busy;
    clearButton.disabled =
      !state || busy || state.messages.length === 0 || isLatestTurnPending();
    if (state && !state.canSend && state.availability !== 'available') {
      chatInput.placeholder = 'KI ist derzeit nicht verfügbar';
    } else if (state && !state.canSend) {
      chatInput.placeholder = 'Bitte aktuellen Durchlauf abschließen';
    } else {
      chatInput.placeholder = 'Beschreibe, was du gegessen oder getan hast …';
    }
  }

  clearButton.addEventListener('click', async () => {
    if (
      disposed ||
      busy ||
      !state ||
      state.messages.length === 0 ||
      isLatestTurnPending()
    ) {
      return;
    }
    busy = true;
    clearChatError();
    updateChatControls();
    try {
      const nextState = await chatConversation.clearHistory();
      if (disposed) {
        return;
      }
      state = nextState;
      renderState();
    } catch (error) {
      if (!disposed) {
        setChatError(chatErrorMessage(error));
      }
    } finally {
      busy = false;
      if (!disposed) {
        updateChatControls();
      }
    }
  });

  photoSelectButton.addEventListener('click', () => {
    if (disposed || busy || !state || !state.canSend) {
      return;
    }
    photoInput.click();
  });

  photoInput.addEventListener('change', async () => {
    if (disposed) {
      photoInput.value = '';
      return;
    }
    if (busy) {
      photoInput.value = '';
      return;
    }
    const file = photoInput.files && photoInput.files[0];
    if (!file) {
      photoInput.value = '';
      return;
    }
    clearChatError();
    clearPhotoStatus();
    pendingPhotoDataUrl = null;
    renderPhotoPreview();
    busy = true;
    updateChatControls();
    setPhotoStatus('Foto wird vorbereitet …');
    try {
      const dataUrl = await preparePhotoFile(file);
      if (disposed) {
        return;
      }
      pendingPhotoDataUrl = dataUrl;
      renderPhotoPreview();
      clearPhotoStatus();
    } catch (error) {
      if (!disposed) {
        pendingPhotoDataUrl = null;
        renderPhotoPreview();
        clearPhotoStatus();
        setChatError(chatErrorMessage(error));
      }
    } finally {
      photoInput.value = '';
      busy = false;
      if (!disposed) {
        updateChatControls();
      }
    }
  });

  photoRemoveButton.addEventListener('click', () => {
    if (disposed || busy) {
      return;
    }
    pendingPhotoDataUrl = null;
    photoInput.value = '';
    clearPhotoStatus();
    clearChatError();
    renderPhotoPreview();
    if (!disposed && photoSelectButton.isConnected) {
      photoSelectButton.focus();
    }
  });

  photoSendButton.addEventListener('click', async () => {
    if (
      disposed ||
      busy ||
      !state ||
      !state.canSend ||
      !pendingPhotoDataUrl
    ) {
      return;
    }
    clearChatError();
    busy = true;
    updateChatControls();
    setPhotoStatus('Foto wird ausgewertet …');
    try {
      const nextState = await chatConversation.sendPhotoMessage({
        photoDataUrl: pendingPhotoDataUrl,
        text: chatInput.value,
        isOnline: isOnlineNow(),
      });
      if (disposed) {
        return;
      }
      pendingPhotoDataUrl = null;
      photoInput.value = '';
      chatInput.value = '';
      clearPhotoStatus();
      state = nextState;
      renderPhotoPreview();
      renderState();
      if (chatInput.isConnected) {
        chatInput.focus();
      }
    } catch (error) {
      if (!disposed) {
        clearPhotoStatus();
        setChatError(chatErrorMessage(error));
      }
    } finally {
      busy = false;
      if (!disposed) {
        updateChatControls();
      }
    }
  });

  function renderMessages(messages) {
    messagesHost.replaceChildren();
    for (const message of messages) {
      const item = document.createElement('article');
      item.className = `chat-message chat-message-${message.role}`;
      item.dataset.testid = 'chat-message';
      item.dataset.role = message.role;
      const role = document.createElement('span');
      role.className = 'chat-role';
      role.textContent = message.role === 'user' ? 'Du' : 'KI';
      const content = document.createElement('p');
      content.className = 'chat-content';
      content.textContent = message.content;
      item.append(role, content);
      messagesHost.append(item);
    }
  }

  function renderProposals() {
    proposalHost.replaceChildren();
    const pendingProposals = state.proposals.filter((proposal) => proposal.status === 'pending');
    for (const proposal of pendingProposals) {
      if (!drafts.has(proposal.id)) {
        drafts.set(
          proposal.id,
          proposal.items.map((item) => ({
            kind: item.kind,
            description: item.description,
            kcal: item.kcal,
          })),
        );
      }
      const draftItems = drafts.get(proposal.id);
      const card = document.createElement('article');
      card.className = 'proposal-review';
      card.dataset.testid = 'proposal-review';
      card.dataset.proposalId = String(proposal.id);

      const cardHeading = document.createElement('h4');
      cardHeading.textContent = 'Vorschlag prüfen';
      card.append(cardHeading);

      const list = document.createElement('ul');
      list.className = 'proposal-items';
      if (draftItems.length === 0) {
        const empty = document.createElement('li');
        empty.className = 'empty-state';
        empty.textContent = 'Alle Einträge wurden entfernt.';
        list.append(empty);
      }

      draftItems.forEach((item, index) => {
        const row = document.createElement('li');
        row.className = 'proposal-item';
        row.dataset.testid = 'proposal-item';
        row.dataset.kind = item.kind;

        const kindLabel = document.createElement('span');
        kindLabel.className = 'proposal-item-kind';
        kindLabel.textContent = item.kind === 'food' ? 'Essen' : 'Bewegung';

        const descriptionInput = document.createElement('input');
        descriptionInput.type = 'text';
        descriptionInput.id = `proposal-desc-${suffix}-${proposal.id}-${index}`;
        descriptionInput.autocomplete = 'off';
        descriptionInput.dataset.testid = 'proposal-item-description';
        descriptionInput.value = item.description;
        descriptionInput.addEventListener('input', () => {
          item.description = descriptionInput.value;
        });

        const kcalInput = document.createElement('input');
        kcalInput.type = 'text';
        kcalInput.inputMode = 'numeric';
        kcalInput.autocomplete = 'off';
        kcalInput.id = `proposal-kcal-${suffix}-${proposal.id}-${index}`;
        kcalInput.dataset.testid = 'proposal-item-kcal';
        kcalInput.value = String(item.kcal);
        kcalInput.addEventListener('input', () => {
          item.kcal = kcalInput.value;
        });

        const removeButton = document.createElement('button');
        removeButton.type = 'button';
        removeButton.textContent = 'Entfernen';
        removeButton.dataset.testid = 'proposal-item-remove';
        removeButton.addEventListener('click', () => {
          draftItems.splice(index, 1);
          renderProposals();
        });

        row.append(
          kindLabel,
          createLabeledControl('Beschreibung', descriptionInput),
          createLabeledControl('Kalorien (kcal)', kcalInput),
          removeButton,
        );
        list.append(row);
      });
      card.append(list);

      const actions = document.createElement('div');
      actions.className = 'form-actions';
      const confirmButton = document.createElement('button');
      confirmButton.type = 'button';
      confirmButton.textContent = 'Bestätigen';
      confirmButton.dataset.testid = 'proposal-confirm';

      const discardButton = document.createElement('button');
      discardButton.type = 'button';
      discardButton.textContent = 'Verwerfen';
      discardButton.dataset.testid = 'proposal-discard';

      const cardError = document.createElement('p');
      cardError.className = 'error';
      cardError.dataset.testid = 'proposal-error';
      cardError.setAttribute('role', 'alert');

      let cardBusy = false;

      confirmButton.addEventListener('click', async () => {
        if (cardBusy) {
          return;
        }
        cardBusy = true;
        confirmButton.disabled = true;
        discardButton.disabled = true;
        cardError.textContent = '';
        clearChatError();
        try {
          const items = draftItems.map((item) => ({
            kind: item.kind,
            description: item.description,
            kcal: item.kcal,
          }));
          const nextState = await chatConversation.confirmProposal(proposal.id, items);
          if (disposed) {
            return;
          }
          drafts.delete(proposal.id);
          state = nextState;
          renderState();
          await notifyDayChanged();
        } catch (error) {
          if (!disposed) {
            cardError.textContent = chatErrorMessage(error);
          }
        } finally {
          cardBusy = false;
          if (confirmButton.isConnected) {
            confirmButton.disabled = false;
            discardButton.disabled = false;
          }
        }
      });

      discardButton.addEventListener('click', async () => {
        if (cardBusy) {
          return;
        }
        cardBusy = true;
        confirmButton.disabled = true;
        discardButton.disabled = true;
        cardError.textContent = '';
        clearChatError();
        try {
          const nextState = await chatConversation.discardProposal(proposal.id);
          if (disposed) {
            return;
          }
          drafts.delete(proposal.id);
          state = nextState;
          renderState();
        } catch (error) {
          if (!disposed) {
            cardError.textContent = chatErrorMessage(error);
          }
        } finally {
          cardBusy = false;
          if (discardButton.isConnected) {
            confirmButton.disabled = false;
            discardButton.disabled = false;
          }
        }
      });

      actions.append(confirmButton, discardButton);
      card.append(actions, cardError);
      proposalHost.append(card);
    }

    for (const proposalId of [...drafts.keys()]) {
      if (!pendingProposals.some((proposal) => proposal.id === proposalId)) {
        drafts.delete(proposalId);
      }
    }
  }

  function renderFailureAndUnavailable() {
    failureHost.replaceChildren();
    unavailableHost.replaceChildren();

    const latestTurn = state.latestTurn;

    if (state.availability === 'unconfigured') {
      unavailableNotice.textContent =
        'Die KI ist nicht konfiguriert. Bitte URL, Token und Modell in den Einstellungen speichern oder Einträge manuell erfassen.';
      unavailableNotice.hidden = false;
    } else if (state.availability === 'offline') {
      unavailableNotice.textContent =
        'Du bist offline. Die KI ist nicht erreichbar; du kannst Einträge manuell erfassen.';
      unavailableNotice.hidden = false;
    } else {
      unavailableNotice.textContent = '';
      unavailableNotice.hidden = true;
    }

    if (latestTurn && (latestTurn.status === 'failed' || latestTurn.status === 'dismissed')) {
      const failureBox = document.createElement('div');
      failureBox.className = 'chat-failure';

      const errorText = document.createElement('p');
      errorText.className = 'error';
      errorText.dataset.testid = 'ai-error';
      errorText.setAttribute('role', 'alert');
      errorText.textContent = turnFailureMessage(latestTurn);

      failureBox.append(errorText);

      const hasUserMessage =
        latestTurn.userMessageId !== null && latestTurn.userMessageId !== undefined;
      if (hasUserMessage) {
        const retryButton = document.createElement('button');
        retryButton.type = 'button';
        retryButton.textContent = 'Erneut versuchen';
        retryButton.dataset.testid = 'ai-retry';
        retryButton.addEventListener('click', async () => {
          if (busy) {
            return;
          }
          busy = true;
          retryButton.disabled = true;
          clearChatError();
          updateChatControls();
          try {
            const nextState = await chatConversation.retryTurn(latestTurn.id, {
              isOnline: isOnlineNow(),
            });
            if (disposed) {
              return;
            }
            state = nextState;
            renderState();
          } catch (error) {
            if (!disposed) {
              setChatError(chatErrorMessage(error));
            }
          } finally {
            busy = false;
            if (!disposed) {
              updateChatControls();
              if (retryButton.isConnected) {
                retryButton.disabled = false;
              }
            }
          }
        });
        failureBox.append(retryButton);
      }

      if (latestTurn.status === 'failed') {
        const manualForm = createManualFallbackForm({
          showDismiss: true,
          onSubmit: async (item) => {
            clearChatError();
            const nextState = await chatConversation.saveManualFallback(latestTurn.id, item);
            if (disposed) {
              return;
            }
            state = nextState;
            renderState();
            await notifyDayChanged();
          },
          onDismiss: async () => {
            const nextState = await chatConversation.dismissTurn(latestTurn.id);
            if (disposed) {
              return;
            }
            state = nextState;
            renderState();
          },
        });
        failureBox.append(manualForm.element);
      }

      failureHost.append(failureBox);
    }

    const shouldShowPreemptiveForm =
      state.availability !== 'available' &&
      (!latestTurn || latestTurn.status !== 'failed');
    if (shouldShowPreemptiveForm) {
      const manualForm = createManualFallbackForm({
        showDismiss: false,
        onSubmit: async (item) => {
          clearChatError();
          const nextState = await chatConversation.addManualTodayEntry(item);
          if (disposed) {
            return;
          }
          state = nextState;
          renderState();
          await notifyDayChanged();
        },
      });
      unavailableHost.append(manualForm.element);
    }
  }

  function renderState() {
    if (!state) {
      return;
    }
    renderMessages(state.messages);
    renderProposals();
    renderFailureAndUnavailable();
    updateChatControls();
  }

  async function loadAndRender({ clearError = true } = {}) {
    try {
      const nextState = await chatConversation.loadState({ isOnline: isOnlineNow() });
      if (disposed) {
        return;
      }
      state = nextState;
      if (clearError) {
        clearChatError();
      }
      renderState();
    } catch (error) {
      if (!disposed) {
        setChatError(chatErrorMessage(error));
      }
    }
  }

  chatForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (disposed || busy || !state || !state.canSend || pendingPhotoDataUrl) {
      return;
    }
    busy = true;
    clearChatError();
    updateChatControls();
    try {
      const nextState = await chatConversation.sendMessage(chatInput.value, {
        isOnline: isOnlineNow(),
      });
      if (disposed) {
        return;
      }
      state = nextState;
      chatInput.value = '';
      renderState();
    } catch (error) {
      if (!disposed) {
        setChatError(chatErrorMessage(error));
      }
    } finally {
      busy = false;
      if (!disposed) {
        updateChatControls();
      }
    }
  });

  const onConnectivityChange = () => {
    if (!disposed) {
      loadAndRender();
    }
  };
  window.addEventListener('online', onConnectivityChange);
  window.addEventListener('offline', onConnectivityChange);
  document.addEventListener('smarter-eat:config-changed', onConnectivityChange);

  const ready = loadAndRender();

  return {
    element: section,
    ready,
    refresh() {
      return loadAndRender();
    },
    destroy() {
      disposed = true;
      pendingPhotoDataUrl = null;
      photoInput.value = '';
      photoImage.removeAttribute('src');
      photoPreview.hidden = true;
      clearPhotoStatus();
      window.removeEventListener('online', onConnectivityChange);
      window.removeEventListener('offline', onConnectivityChange);
      document.removeEventListener('smarter-eat:config-changed', onConnectivityChange);
      container.replaceChildren();
    },
  };
}

export default mountChatView;
