import {
  createEntryForm,
  entryErrorMessage,
  renderDayMetrics,
  renderEntryList,
} from './entry-form.js';
import { formatGermanDate } from '../control/local-date.js';

export function mountTodayView(
  container,
  {
    dayLog,
    mountChat = null,
    mountRecommendation = null,
    onProfileRequired = null,
  } = {},
) {
  let disposed = false;
  let currentDay = null;
  let chatController = null;
  let recommendationController = null;
  let profileController = null;

  const section = document.createElement('section');
  section.className = 'today-view';
  section.dataset.testid = 'today-view';

  const header = document.createElement('header');
  header.className = 'view-header';
  const heading = document.createElement('h2');
  heading.textContent = 'Heute';
  const dateOutput = document.createElement('p');
  dateOutput.className = 'today-date';
  dateOutput.dataset.testid = 'today-date';
  header.append(heading, dateOutput);

  const errorOutput = document.createElement('p');
  errorOutput.className = 'error';
  errorOutput.dataset.testid = 'today-error';
  errorOutput.setAttribute('role', 'alert');

  const content = document.createElement('div');
  content.className = 'today-content';

  const dayContent = document.createElement('div');
  dayContent.className = 'today-day';
  const metricsHost = document.createElement('div');
  metricsHost.className = 'metrics-host';

  const recommendationHost = document.createElement('div');
  recommendationHost.className = 'calorie-recommendation-host';

  const foodSection = document.createElement('section');
  foodSection.className = 'entry-section';
  const foodHeading = document.createElement('h3');
  foodHeading.textContent = 'Essen';
  const foodEmpty = document.createElement('p');
  foodEmpty.className = 'empty-state';
  foodEmpty.textContent = 'Noch keine Essenseinträge.';
  const foodList = document.createElement('ul');
  foodList.className = 'entry-list';
  foodList.dataset.testid = 'food-list';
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
  movementList.dataset.testid = 'movement-list';
  movementSection.append(movementHeading, movementEmpty, movementList);

  const editHost = document.createElement('div');
  editHost.className = 'entry-edit-host';

  dayContent.append(
    metricsHost,
    recommendationHost,
    foodSection,
    movementSection,
    editHost,
  );
  const chatHost = document.createElement('div');
  chatHost.className = 'chat-host';
  content.append(dayContent, chatHost);

  const profileGateHost = document.createElement('div');
  profileGateHost.className = 'profile-gate';
  profileGateHost.dataset.testid = 'profile-gate';

  section.append(header, errorOutput, content, profileGateHost);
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
        await refreshDay();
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
      if (!disposed) {
        closeEditForm();
        await refreshDay();
      }
    } catch (error) {
      if (!disposed) {
        errorOutput.textContent = entryErrorMessage(error);
      }
    }
  }

  function renderDay(day) {
    currentDay = day;
    dateOutput.textContent = formatGermanDate(day.dateKey);
    dateOutput.dataset.date = day.dateKey;
    renderDayMetrics(metricsHost, day);
    const handlers = { onEdit: openEditForm, onDelete: handleDelete };
    renderEntryList({
      listElement: foodList,
      emptyElement: foodEmpty,
      entries: day.foodEntries,
      type: 'food',
      ...handlers,
    });
    renderEntryList({
      listElement: movementList,
      emptyElement: movementEmpty,
      entries: day.movementEntries,
      type: 'movement',
      ...handlers,
    });
  }

  async function destroyProfileGate() {
    if (profileController && typeof profileController.destroy === 'function') {
      profileController.destroy();
    }
    profileController = null;
    profileGateHost.replaceChildren();
  }

  async function showProfileGate() {
    content.hidden = true;
    profileGateHost.hidden = false;
    profileGateHost.replaceChildren();
    const gateHeading = document.createElement('h2');
    gateHeading.textContent = 'Profil einrichten';
    const gateText = document.createElement('p');
    gateText.textContent =
      'Bitte lege zuerst dein Profil an. Danach kannst du deinen heutigen Tag erfassen und auswerten.';
    const formHost = document.createElement('div');
    profileGateHost.append(gateHeading, gateText, formHost);
    if (typeof onProfileRequired === 'function') {
      try {
        profileController = await onProfileRequired(formHost);
      } catch {
        errorOutput.textContent = 'Profilformular konnte nicht angezeigt werden.';
      }
    }
  }

  async function ensureChatMounted() {
    if (chatController || typeof mountChat !== 'function' || disposed) {
      return;
    }
    try {
      chatController = await mountChat(chatHost, { onDayChanged: refreshDay });
    } catch {
      const chatError = document.createElement('p');
      chatError.className = 'error';
      chatError.setAttribute('role', 'alert');
      chatError.textContent = 'Chat konnte nicht geladen werden.';
      chatHost.append(chatError);
    }
  }

  async function ensureRecommendationMounted() {
    if (
      recommendationController ||
      typeof mountRecommendation !== 'function' ||
      disposed
    ) {
      return;
    }
    try {
      const controller = await mountRecommendation(recommendationHost, {});
      if (disposed) {
        if (controller && typeof controller.destroy === 'function') {
          controller.destroy();
        }
        return;
      }
      recommendationController = controller;
    } catch {
      recommendationHost.replaceChildren();
    }
  }

  async function refreshDay() {
    try {
      const day = await dayLog.getToday();
      if (disposed) {
        return;
      }
      errorOutput.textContent = '';
      await destroyProfileGate();
      content.hidden = false;
      profileGateHost.hidden = true;
      renderDay(day);
      await ensureChatMounted();
      await ensureRecommendationMounted();
      if (
        recommendationController &&
        typeof recommendationController.refresh === 'function'
      ) {
        Promise.resolve(
          recommendationController.refresh({ day }),
        ).catch(() => {});
      }
    } catch (error) {
      if (disposed) {
        return;
      }
      if (error?.code === 'PROFILE_REQUIRED') {
        errorOutput.textContent = '';
        await showProfileGate();
        return;
      }
      errorOutput.textContent = entryErrorMessage(error);
    }
  }

  const onVisibilityChange = () => {
    if (!disposed && document.visibilityState === 'visible') {
      refreshDay();
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  const ready = refreshDay();

  return {
    element: section,
    ready,
    refresh: refreshDay,
    getCurrentDay() {
      return currentDay;
    },
    destroy() {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      closeEditForm();
      destroyProfileGate();
      if (chatController && typeof chatController.destroy === 'function') {
        chatController.destroy();
      }
      chatController = null;
      if (
        recommendationController &&
        typeof recommendationController.destroy === 'function'
      ) {
        recommendationController.destroy();
      }
      recommendationController = null;
      recommendationHost.replaceChildren();
      container.replaceChildren();
    },
  };
}

export default mountTodayView;
