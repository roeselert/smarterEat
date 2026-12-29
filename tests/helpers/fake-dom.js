function describeProperty(target, key, value) {
  Object.defineProperty(target, key, {
    value,
    configurable: true,
    writable: true,
  });
}

export function createFakeElement(tagName = 'div') {
  const listeners = new Map();
  const attributes = new Map();
  const element = {
    tagName: String(tagName).toUpperCase(),
    className: '',
    dataset: {},
    children: [],
    textContent: '',
    type: '',
    id: '',
    htmlFor: '',
    value: '',
    checked: false,
    disabled: false,
    hidden: false,
    tabIndex: 0,
    parent: null,
    clickCount: 0,
    focused: false,
    defaultPrevented: false,
    setAttribute(name, value) {
      attributes.set(name, String(value));
    },
    getAttribute(name) {
      return attributes.has(name) ? attributes.get(name) : null;
    },
    removeAttribute(name) {
      attributes.delete(name);
    },
    hasAttribute(name) {
      return attributes.has(name);
    },
    append(...nodes) {
      for (const node of nodes) {
        if (node && typeof node === 'object') {
          if (node.parent && typeof node.parent.removeChild === 'function') {
            node.parent.removeChild(node);
          }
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
    removeChild(node) {
      const index = this.children.indexOf(node);
      if (index >= 0) {
        this.children.splice(index, 1);
        node.parent = null;
      }
    },
    remove() {
      if (this.parent) {
        this.parent.removeChild(this);
      }
    },
    addEventListener(type, handler) {
      if (!listeners.has(type)) {
        listeners.set(type, []);
      }
      listeners.get(type).push(handler);
    },
    removeEventListener(type, handler) {
      const handlers = listeners.get(type) ?? [];
      const index = handlers.indexOf(handler);
      if (index >= 0) {
        handlers.splice(index, 1);
      }
    },
    listenerCount(type) {
      return (listeners.get(type) ?? []).length;
    },
    async emit(type, event = {}) {
      const fullEvent = {
        type,
        target: this,
        defaultPrevented: false,
        preventDefault() {
          fullEvent.defaultPrevented = true;
          this.defaultPrevented = true;
        },
        ...event,
      };
      // `event.preventDefault` must mutate the created event object.
      if (event.preventDefault === undefined) {
        fullEvent.preventDefault = () => {
          fullEvent.defaultPrevented = true;
        };
      }
      const handlers = [...(listeners.get(type) ?? [])];
      await Promise.all(handlers.map((handler) => handler(fullEvent)));
      return fullEvent;
    },
    click() {
      this.clickCount += 1;
      const results = [];
      for (const handler of [...(listeners.get('click') ?? [])]) {
        results.push(handler({ target: this }));
      }
      if (this.tagName === 'INPUT' && this.type === 'checkbox') {
        this.checked = !this.checked;
        for (const handler of [...(listeners.get('change') ?? [])]) {
          results.push(handler({ target: this }));
        }
      }
      return Promise.all(results);
    },
    focus() {
      const active = globalThis.document?.activeElement ?? null;
      if (active && active !== this) {
        active.focused = false;
      }
      if (globalThis.document) {
        globalThis.document.activeElement = this;
      }
      this.focused = true;
    },
  };
  return element;
}

export function installFakeDom() {
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  const documentElement = createFakeElement('document');
  const body = createFakeElement('body');
  const windowElement = createFakeElement('window');
  const createdElements = [];

  const fakeDocument = {
    ...documentElement,
    body,
    activeElement: null,
    visibilityState: 'visible',
    createElement(tagName) {
      const element = createFakeElement(tagName);
      createdElements.push(element);
      return element;
    },
  };
  // Keep event methods bound to the document object itself.
  fakeDocument.addEventListener = documentElement.addEventListener.bind(fakeDocument);
  fakeDocument.removeEventListener = documentElement.removeEventListener.bind(fakeDocument);
  fakeDocument.listenerCount = documentElement.listenerCount.bind(fakeDocument);
  fakeDocument.emit = documentElement.emit.bind(fakeDocument);

  const fakeWindow = {
    ...windowElement,
    addEventListener: (type, handler) => windowElement.addEventListener(type, handler),
    removeEventListener: (type, handler) => windowElement.removeEventListener(type, handler),
    listenerCount: (type) => windowElement.listenerCount(type),
    emit: (type, event) => windowElement.emit(type, event),
  };

  describeProperty(globalThis, 'document', fakeDocument);
  describeProperty(globalThis, 'window', fakeWindow);

  return {
    document: fakeDocument,
    window: fakeWindow,
    body,
    createdElements,
    restore() {
      if (previousDocument) {
        Object.defineProperty(globalThis, 'document', previousDocument);
      } else {
        delete globalThis.document;
      }
      if (previousWindow) {
        Object.defineProperty(globalThis, 'window', previousWindow);
      } else {
        delete globalThis.window;
      }
    },
  };
}

export function findElement(root, predicate) {
  if (!root) {
    return null;
  }
  if (predicate(root)) {
    return root;
  }
  for (const child of root.children ?? []) {
    const found = findElement(child, predicate);
    if (found) {
      return found;
    }
  }
  return null;
}

export function findAllElements(root, predicate, results = []) {
  if (!root) {
    return results;
  }
  if (predicate(root)) {
    results.push(root);
  }
  for (const child of root.children ?? []) {
    findAllElements(child, predicate, results);
  }
  return results;
}

export function findByTestId(root, testId) {
  return findElement(root, (node) => node.dataset?.testid === testId);
}

export function allText(root) {
  const parts = [];
  if (typeof root?.textContent === 'string' && root.textContent.length > 0) {
    parts.push(root.textContent);
  }
  for (const child of root?.children ?? []) {
    const childText = allText(child);
    if (childText.length > 0) {
      parts.push(childText);
    }
  }
  return parts.join('\n');
}

export function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
