import {
  createEntryForm,
  entryErrorMessage,
  renderDayMetrics,
  renderEntryList,
} from './entry-form.js';
import { formatGermanDate } from '../control/local-date.js';

export function mountDayView(
  container,
  { dayLog, dateKey, initialDay, onChanged = async () => {} } = {},
) {
  let disposed = false;
  let firstLoad = true;
  let copyBusy = false;
  let currentDay = null;

  const section = document.createElement('section');
  section.className = 'day-view';
  section.dataset.testid = 'day-view';

  const header = document.createElement('header');
  header.className = 'view-header';
  const heading = document.createElement('h2');
  heading.textContent = 'Tag';
  const dateOutput = document.createElement('p');
  dateOutput.className = 'day-date';
  dateOutput.dataset.testid = 'day-date';
  dateOutput.textContent = formatGermanDate(dateKey);
  dateOutput.dataset.date = dateKey;
  header.append(heading, dateOutput);

  const errorOutput = document.createElement('p');
  errorOutput.className = 'error';
  errorOutput.dataset.testid = 'day-error';
  errorOutput.setAttribute('role', 'alert');

  const metricsHost = document.createElement('div');
  metricsHost.className = 'metrics-host';

  const foodSection = document.createElement('section');
  foodSection.className = 'entry-section';
  const foodHeading = document.createElement('h3');
  foodHeading.textContent = 'Essen';
  const foodEmpty = document.createElement('p');
  foodEmpty.className = 'empty-state';
  foodEmpty.textContent = 'Noch keine Essenseinträge.';
  const foodList = document.createElement('ul');
  foodList.className = 'entry-list';
  foodList.dataset.testid = 'past-food-list';
  foodSection.append(foodHeading, foodEmpty, foodList);

  const movementSection = document.createElement('section');
  movementSection.className = 'entry-section';
  const movementHeading = document.createElement('h3');
  movementHeading.textContent = 'Bewegung';
  const movementEmpty = document.createElement('p');
  movementEmpty.className = 'empty-state';
  movementEmpty.textContent = 'Noch keine Bewegungseinträge.';
  const movementList = document.createElement('ul');
  movementList.className = 'entry-list';
  movementList.dataset.testid = 'past-movement-list';
  movementSection.append(movementHeading, movementEmpty, movementList);

  const copySection = document.createElement('section');
  copySection.className = 'day-copy-action';

  const copyButton = document.createElement('button');
  copyButton.type = 'button';
  copyButton.className = 'secondary';
  copyButton.textContent = 'Einträge in heute übernehmen';
  copyButton.dataset.testid = 'copy-day-to-today';
  copyButton.disabled = true;

  const copyStatus = document.createElement('p');
  copyStatus.className = 'day-copy-status';
  copyStatus.dataset.testid = 'copy-day-status';
  copyStatus.setAttribute('role', 'status');

  const copyError = document.createElement('p');
  copyError.className = 'error';
  copyError.dataset.testid = 'copy-day-error';
  copyError.setAttribute('role', 'alert');

  copySection.append(copyButton, copyStatus, copyError);

  const editHost = document.createElement('div');
  editHost.className = 'entry-edit-host';

  const addHost = document.createElement('section');
  addHost.className = 'add-entry-section';
  const addHeading = document.createElement('h3');
  addHeading.textContent = 'Eintrag hinzufügen';
  const addForm = createEntryForm({
    allowKind: true,
    submitLabel: 'Eintrag hinzufügen',
    resetOnSuccess: true,
    testIds: {
      form: 'past-entry-form',
      kind: 'past-entry-kind',
      description: 'past-entry-description',
      kcal: 'past-entry-kcal',
      submit: 'past-entry-add',
      error: 'past-entry-error',
    },
    onSubmit: async (input) => {
      if (input.kind === 'food') {
        await dayLog.addFoodEntry(dateKey, {
          description: input.description,
          kcal: input.kcal,
          source: 'manual',
        });
      } else {
        await dayLog.addMovementEntry(dateKey, {
          description: input.description,
          kcal: input.kcal,
          source: 'manual',
        });
      }
      await loadAndRender();
      await onChanged();
    },
  });
  addHost.append(addHeading, addForm.element);

  section.append(
    header,
    errorOutput,
    metricsHost,
    foodSection,
    movementSection,
    copySection,
    editHost,
    addHost,
  );
  container.replaceChildren(section);

  function closeEditForm() {
    editHost.replaceChildren();
  }

  function openEditForm(type, entry) {
    closeEditForm();
    const form = createEntryForm({
      kind: type,
      allowKind: false,
      initial: { description: entry.description, kcal: entry.kcal },
      submitLabel: 'Speichern',
      onCancel: closeEditForm,
      onSubmit: async (input) => {
        if (type === 'food') {
          await dayLog.updateFoodEntry(entry.id, {
            description: input.description,
            kcal: input.kcal,
          });
        } else {
          await dayLog.updateMovementEntry(entry.id, {
            description: input.description,
            kcal: input.kcal,
          });
        }
        closeEditForm();
        await loadAndRender();
        await onChanged();
      },
    });
    editHost.append(form.element);
    form.descriptionInput.focus();
  }

  async function handleDelete(type, entry) {
    errorOutput.textContent = '';
    try {
      if (type === 'food') {
        await dayLog.deleteFoodEntry(entry.id);
      } else {
        await dayLog.deleteMovementEntry(entry.id);
      }
      if (disposed) {
        return;
      }
      closeEditForm();
      await loadAndRender();
      await onChanged();
    } catch (error) {
      if (!disposed) {
        errorOutput.textContent = entryErrorMessage(error);
      }
    }
  }

  function updateCopyAction(day) {
    copyButton.disabled = disposed || copyBusy || !day || !day.hasEntries();
  }

  async function handleCopy() {
    if (disposed || copyBusy) {
      return;
    }
    copyStatus.textContent = '';
    copyError.textContent = '';
    copyBusy = true;
    updateCopyAction(currentDay);
    try {
      const result = await dayLog.copyEntriesToToday(dateKey);
      if (disposed) {
        return;
      }
      copyBusy = false;
      updateCopyAction(currentDay);
      const copiedCount = result?.copiedCount ?? 0;
      copyStatus.textContent =
        copiedCount === 1
          ? '1 Eintrag wurde nach heute übernommen.'
          : `${copiedCount} Einträge wurden nach heute übernommen.`;
    } catch (error) {
      if (disposed) {
        return;
      }
      copyBusy = false;
      updateCopyAction(currentDay);
      copyError.textContent = entryErrorMessage(error);
    }
  }

  copyButton.addEventListener('click', handleCopy);

  function renderDay(day) {
    currentDay = day;
    renderDayMetrics(metricsHost, day);
    const foodEntries = day ? day.foodEntries : [];
    const movementEntries = day ? day.movementEntries : [];
    const pastHandlers = {
      editTestId: 'past-entry-edit',
      deleteTestId: 'past-entry-delete',
      onEdit: openEditForm,
      onDelete: handleDelete,
    };
    renderEntryList({
      listElement: foodList,
      emptyElement: foodEmpty,
      entries: foodEntries,
      type: 'food',
      ...pastHandlers,
    });
    renderEntryList({
      listElement: movementList,
      emptyElement: movementEmpty,
      entries: movementEntries,
      type: 'movement',
      ...pastHandlers,
    });
    updateCopyAction(day);
  }

  async function loadAndRender() {
    try {
      let day;
      if (firstLoad && initialDay !== undefined) {
        day = initialDay;
        firstLoad = false;
      } else {
        day = await dayLog.getDay(dateKey);
      }
      if (disposed) {
        return;
      }
      errorOutput.textContent = '';
      addHost.hidden = false;
      closeEditForm();
      renderDay(day);
    } catch (error) {
      if (!disposed) {
        addHost.hidden = true;
        errorOutput.textContent = entryErrorMessage(error);
        renderDay(null);
      }
    }
  }

  const ready = loadAndRender();

  return {
    element: section,
    ready,
    refresh: loadAndRender,
    destroy() {
      disposed = true;
      updateCopyAction(currentDay);
      closeEditForm();
      container.replaceChildren();
    },
  };
}

export default mountDayView;
