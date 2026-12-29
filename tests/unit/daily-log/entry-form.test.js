import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  entryErrorMessage,
  renderDayMetrics,
  renderEntryList,
} from '../../../src/smarter-eat/daily-log/boundary/entry-form.js';

function createFakeElement(tagName) {
  const listeners = new Map();
  const attributes = new Map();
  return {
    tagName: String(tagName).toUpperCase(),
    className: '',
    dataset: {},
    children: [],
    textContent: '',
    type: '',
    disabled: false,
    hidden: false,
    parent: null,
    setAttribute(name, value) {
      attributes.set(name, String(value));
    },
    getAttribute(name) {
      return attributes.has(name) ? attributes.get(name) : null;
    },
    hasAttribute(name) {
      return attributes.has(name);
    },
    addEventListener(type, handler) {
      if (!listeners.has(type)) {
        listeners.set(type, []);
      }
      listeners.get(type).push(handler);
    },
    append(...nodes) {
      for (const node of nodes) {
        if (node && typeof node === 'object') {
          node.parent = this;
          this.children.push(node);
        }
      }
    },
    replaceChildren(...nodes) {
      for (const child of this.children) {
        child.parent = null;
      }
      this.children = [];
      this.append(...nodes);
    },
    click() {
      for (const handler of listeners.get('click') ?? []) {
        handler({ target: this });
      }
    },
  };
}

function installFakeDocument() {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    value: {
      createElement(tagName) {
        return createFakeElement(tagName);
      },
    },
    configurable: true,
    writable: true,
  });
  return () => {
    if (previous) {
      Object.defineProperty(globalThis, 'document', previous);
    } else {
      delete globalThis.document;
    }
  };
}

function findAll(root, predicate, results = []) {
  if (root && predicate(root)) {
    results.push(root);
  }
  for (const child of root?.children ?? []) {
    findAll(child, predicate, results);
  }
  return results;
}

function findButtons(root) {
  return findAll(root, (node) => node.tagName === 'BUTTON');
}

function findTestId(root, testId) {
  return findAll(root, (node) => node.dataset?.testid === testId);
}

let restoreDocument;

beforeEach(() => {
  restoreDocument = installFakeDocument();
});

afterEach(() => {
  restoreDocument();
});

describe('entry-form German error mapping (FR-3, NFR-3)', () => {
  it('maps copy and validation errors to German messages and no longer maps NO_ENTRIES_TO_COPY', () => {
    expect(entryErrorMessage({ code: 'INVALID_DATE' })).toBe(
      'Bitte wähle ein gültiges Datum.',
    );
    expect(entryErrorMessage({ code: 'FUTURE_DATE' })).toBe(
      'Zukünftige Tage können nicht bearbeitet werden.',
    );
    expect(entryErrorMessage({ code: 'COPY_SOURCE_NOT_PAST' })).toBe(
      'Nur Einträge vergangener Tage können nach heute übernommen werden.',
    );
    expect(entryErrorMessage({ code: 'ENTRY_NOT_FOUND' })).toBe(
      'Der Eintrag wurde nicht gefunden.',
    );
    expect(entryErrorMessage({ code: 'PROFILE_REQUIRED' })).toBe(
      'Bitte lege zuerst dein Profil an.',
    );
    expect(entryErrorMessage({ code: 'NO_ENTRIES_TO_COPY' })).toBe(
      'Die Aktion ist fehlgeschlagen. Bitte Eingaben prüfen.',
    );
    expect(entryErrorMessage(new Error('unerwartet'))).toBe(
      'Die Aktion ist fehlgeschlagen. Bitte Eingaben prüfen.',
    );
    expect(entryErrorMessage(null)).toBe(
      'Die Aktion ist fehlgeschlagen. Bitte Eingaben prüfen.',
    );
  });
});

describe('renderEntryList copy hook (FR-1, FR-2, NFR-3)', () => {
  it('renders no copy button when onCopy is omitted or not a function (Today view behavior)', () => {
    for (const onCopy of [undefined, null, 'not-a-function']) {
      const listElement = createFakeElement('ul');
      const emptyElement = createFakeElement('p');
      const entries = [{ id: 1, description: 'Apfel', kcal: 100, source: 'manual' }];
      const onEdit = vi.fn();
      const onDelete = vi.fn();

      renderEntryList({
        listElement,
        emptyElement,
        entries,
        type: 'food',
        onCopy,
        onEdit,
        onDelete,
      });

      expect(emptyElement.hidden).toBe(true);
      expect(listElement.children).toHaveLength(1);
      const buttons = findButtons(listElement.children[0]);
      expect(buttons.map((button) => button.textContent)).toEqual([
        'Bearbeiten',
        'Löschen',
      ]);
      expect(findTestId(listElement, 'entry-copy')).toEqual([]);
      expect(findTestId(listElement, 'copy-entry-to-today')).toEqual([]);
    }
  });

  it('renders per-entry copy buttons for food and movement with label, test hook, aria-label, order and callback', () => {
    const foodEntries = [
      { id: 7, description: 'Suppe', kcal: 600, source: 'manual' },
      { id: 8, description: 'Lange „Beschreibung“ & mehr', kcal: 150, source: 'ai' },
    ];
    const movementEntry = { id: 9, description: 'Radfahren', kcal: 250, source: 'manual' };
    const onCopy = vi.fn();
    const onEdit = vi.fn();
    const onDelete = vi.fn();

    const foodList = createFakeElement('ul');
    const foodEmpty = createFakeElement('p');
    renderEntryList({
      listElement: foodList,
      emptyElement: foodEmpty,
      entries: foodEntries,
      type: 'food',
      copyTestId: 'copy-entry-to-today',
      onCopy,
      onEdit,
      onDelete,
    });

    expect(foodEmpty.hidden).toBe(true);
    expect(foodList.children).toHaveLength(2);
    foodList.children.forEach((item, index) => {
      const entry = foodEntries[index];
      const actions = findAll(
        item,
        (node) => node.tagName === 'SPAN' && node.className === 'entry-actions',
      )[0];
      expect(actions).toBeTruthy();
      const buttons = findButtons(item);
      expect(buttons.map((button) => button.textContent)).toEqual([
        'Nach heute übernehmen',
        'Bearbeiten',
        'Löschen',
      ]);
      const copyButton = buttons[0];
      expect(copyButton.type).toBe('button');
      expect(copyButton.parent).toBe(actions);
      expect(copyButton.dataset.testid).toBe('copy-entry-to-today');
      expect(copyButton.getAttribute('aria-label')).toBe(
        `„${entry.description}“ nach heute übernehmen`,
      );
    });

    findButtons(foodList.children[0])[0].click();
    expect(onCopy).toHaveBeenCalledWith('food', foodEntries[0]);
    findButtons(foodList.children[1])[0].click();
    expect(onCopy).toHaveBeenCalledWith('food', foodEntries[1]);
    expect(onCopy).toHaveBeenCalledTimes(2);
    expect(onEdit).not.toHaveBeenCalled();
    expect(onDelete).not.toHaveBeenCalled();

    const movementList = createFakeElement('ul');
    const movementEmpty = createFakeElement('p');
    renderEntryList({
      listElement: movementList,
      emptyElement: movementEmpty,
      entries: [movementEntry],
      type: 'movement',
      copyTestId: 'copy-entry-to-today',
      onCopy,
      onEdit,
      onDelete,
    });
    const movementButtons = findButtons(movementList.children[0]);
    expect(movementButtons.map((button) => button.textContent)).toEqual([
      'Nach heute übernehmen',
      'Bearbeiten',
      'Löschen',
    ]);
    expect(movementButtons[0].dataset.testid).toBe('copy-entry-to-today');
    expect(movementButtons[0].getAttribute('aria-label')).toBe(
      '„Radfahren“ nach heute übernehmen',
    );
    movementButtons[0].click();
    expect(onCopy).toHaveBeenLastCalledWith('movement', movementEntry);

    // Existing edit/delete behavior remains wired.
    findButtons(movementList.children[0])[1].click();
    findButtons(movementList.children[0])[2].click();
    expect(onEdit).toHaveBeenCalledWith('movement', movementEntry);
    expect(onDelete).toHaveBeenCalledWith('movement', movementEntry);
  });

  it('uses the default entry-copy test hook when copyTestId is omitted', () => {
    const listElement = createFakeElement('ul');
    const emptyElement = createFakeElement('p');
    const entry = { id: 12, description: 'Brot', kcal: 200, source: 'manual' };
    renderEntryList({
      listElement,
      emptyElement,
      entries: [entry],
      type: 'food',
      onCopy: vi.fn(),
      onEdit: vi.fn(),
      onDelete: vi.fn(),
    });
    const copyButtons = findTestId(listElement, 'entry-copy');
    expect(copyButtons).toHaveLength(1);
    expect(copyButtons[0].textContent).toBe('Nach heute übernehmen');
    expect(copyButtons[0].getAttribute('aria-label')).toBe(
      '„Brot“ nach heute übernehmen',
    );
  });
});

describe('renderDayMetrics has no calorie-reduction suggestion (FR-6)', () => {
  function makeDay(foodEntries) {
    return {
      foodEntries,
      movementEntries: [],
      goalOffsetKcal: null,
      snapshot: { restingEnergyKcal: 1780 },
      intakeKcal: () => foodEntries.reduce((sum, entry) => sum + entry.kcal, 0),
      movementKcal: () => 0,
      expenditureKcal: () => 1780,
      effectiveBudgetKcal: () => 1780,
      remainingKcal: () => 1780 - foodEntries.reduce((sum, entry) => sum + entry.kcal, 0),
      trafficLight: () => 'yellow',
    };
  }

  it('renders traffic light and metrics only and never a suggestion box or deterministic text', () => {
    const host = createFakeElement('div');
    const day = makeDay([{ description: 'Pizza Salami', kcal: 1000 }]);
    renderDayMetrics(host, day);

    expect(findTestId(host, 'traffic-light')).toHaveLength(1);
    expect(findTestId(host, 'calorie-suggestion')).toEqual([]);
    expect(findTestId(host, 'calorie-suggestion-text')).toEqual([]);
    expect(findTestId(host, 'intake')[0].textContent).toBe('1000 kcal');
    const text = JSON.stringify(
      findAll(host, () => true).map((node) => node.textContent),
    );
    expect(text).not.toContain('Tipp für das nächste Mal');
    expect(text).not.toContain('Nächstes Mal');
    expect(text).not.toContain('kleinere Portion');
    expect(text).not.toContain('einsparen');

    const emptyHost = createFakeElement('div');
    renderDayMetrics(emptyHost, null);
    expect(findTestId(emptyHost, 'calorie-suggestion')).toEqual([]);
    expect(emptyHost.children[0].textContent).toBe(
      'Für diesen Tag gibt es noch keine Einträge.',
    );
  });
});
