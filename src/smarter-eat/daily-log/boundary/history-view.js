import { entryErrorMessage } from './entry-form.js';
import { mountDayView } from './day-view.js';
import {
  compareDateKeys,
  formatGermanDate,
  isValidDateKey,
  toLocalDateKey,
} from '../control/local-date.js';
import { trafficLightLabel } from '../entity/traffic-light.js';

function createSummaryItem(summary, onSelect) {
  const item = document.createElement('li');
  item.className = 'history-item';

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'history-day-link';
  button.dataset.testid = 'history-day-link';
  button.dataset.date = summary.dateKey;

  const dateSpan = document.createElement('span');
  dateSpan.className = 'history-date';
  dateSpan.textContent = formatGermanDate(summary.dateKey);

  const intakeSpan = document.createElement('span');
  intakeSpan.textContent = `Aufnahme: ${summary.intakeKcal} kcal`;

  const budgetSpan = document.createElement('span');
  budgetSpan.textContent = `Tagesbudget: ${summary.effectiveBudgetKcal} kcal`;

  const remainingSpan = document.createElement('span');
  remainingSpan.textContent = `Rest-Budget: ${summary.remainingKcal} kcal`;

  const trafficSpan = document.createElement('span');
  trafficSpan.className = `traffic-text traffic-${summary.trafficLight}`;
  trafficSpan.textContent = `Ampel: ${trafficLightLabel(summary.trafficLight)}`;

  button.append(dateSpan, intakeSpan, budgetSpan, remainingSpan, trafficSpan);
  button.addEventListener('click', () => onSelect(summary.dateKey));
  item.append(button);
  return item;
}

export function mountHistoryView(
  container,
  { dayLog, onSelectToday = async () => {}, now = () => new Date() } = {},
) {
  let disposed = false;
  let dayController = null;

  const section = document.createElement('section');
  section.className = 'history-view';
  section.dataset.testid = 'history-view';

  const heading = document.createElement('h2');
  heading.textContent = 'Verlauf';

  const dateForm = document.createElement('form');
  dateForm.className = 'date-open-form';
  dateForm.noValidate = true;

  const dateLabel = document.createElement('label');
  dateLabel.textContent = 'Datum';
  const dateInput = document.createElement('input');
  dateInput.type = 'date';
  dateInput.id = 'day-date-input';
  dateInput.dataset.testid = 'day-date-input';
  dateInput.max = toLocalDateKey(now());
  dateLabel.htmlFor = dateInput.id;

  const openButton = document.createElement('button');
  openButton.type = 'submit';
  openButton.textContent = 'Tag öffnen';
  openButton.dataset.testid = 'day-open';

  dateForm.append(dateLabel, dateInput, openButton);

  const errorOutput = document.createElement('p');
  errorOutput.className = 'error';
  errorOutput.dataset.testid = 'history-error';
  errorOutput.setAttribute('role', 'alert');

  const listHeading = document.createElement('h3');
  listHeading.textContent = 'Frühere Tage';
  const listEmpty = document.createElement('p');
  listEmpty.className = 'empty-state';
  listEmpty.textContent = 'Noch keine vergangenen Tage.';
  const list = document.createElement('ul');
  list.className = 'history-list';
  list.dataset.testid = 'history-list';

  const dayHost = document.createElement('div');
  dayHost.className = 'selected-day-host';

  section.append(
    heading,
    dateForm,
    errorOutput,
    listHeading,
    listEmpty,
    list,
    dayHost,
  );
  container.replaceChildren(section);

  function destroyDayView() {
    if (dayController && typeof dayController.destroy === 'function') {
      dayController.destroy();
    }
    dayController = null;
  }

  async function refreshList() {
    try {
      const summaries = await dayLog.listHistory();
      if (disposed) {
        return;
      }
      list.replaceChildren();
      listEmpty.hidden = summaries.length > 0;
      for (const summary of summaries) {
        list.append(createSummaryItem(summary, openDate));
      }
    } catch (error) {
      if (!disposed) {
        errorOutput.textContent = entryErrorMessage(error);
      }
    }
  }

  async function openDate(dateKey) {
    if (disposed) {
      return;
    }
    errorOutput.textContent = '';
    if (!isValidDateKey(dateKey)) {
      errorOutput.textContent = entryErrorMessage({ code: 'INVALID_DATE' });
      return;
    }
    const todayKey = toLocalDateKey(now());
    if (compareDateKeys(dateKey, todayKey) === 0) {
      destroyDayView();
      await onSelectToday();
      return;
    }
    try {
      const day = await dayLog.getDay(dateKey);
      if (disposed) {
        return;
      }
      destroyDayView();
      dayController = mountDayView(dayHost, {
        dayLog,
        dateKey,
        initialDay: day,
        onChanged: refreshList,
      });
    } catch (error) {
      if (!disposed) {
        destroyDayView();
        errorOutput.textContent = entryErrorMessage(error);
      }
    }
  }

  dateForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (disposed) {
      return;
    }
    const dateKey = dateInput.value;
    if (!dateKey) {
      errorOutput.textContent = entryErrorMessage({ code: 'INVALID_DATE' });
      return;
    }
    await openDate(dateKey);
  });

  const ready = refreshList();

  return {
    element: section,
    ready,
    refresh() {
      return refreshList();
    },
    destroy() {
      disposed = true;
      destroyDayView();
      container.replaceChildren();
    },
  };
}

export default mountHistoryView;
