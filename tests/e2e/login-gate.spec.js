import { test, expect } from '@playwright/test';
import { setupTestAuth } from '../helpers/auth.js';

const LOGIN_GATE_MODULE =
  './src/smarter-eat/hf-auth/boundary/login-gate.js';

test.describe('Login gate mounting and lifecycle (FR-7)', () => {
  test('FR-7: unauthenticated boot mounts exactly one visible gate inside #app', async ({
    page,
  }) => {
    await setupTestAuth(page, { authenticated: false });
    await page.goto('./');

    const gate = page.getByTestId('login-gate');
    await expect(gate).toBeVisible();
    await expect(gate).toHaveCount(1);
    await expect(page.getByRole('heading', { name: 'Anmeldung erforderlich' })).toBeVisible();
    await expect(page.getByTestId('login-button')).toHaveText(
      'Mit Hugging Face anmelden',
    );
    await expect(page.getByTestId('login-button')).toBeEnabled();

    const appChildren = await page.locator('#app').evaluate((root) =>
      Array.from(root.children).map((child) => ({
        tagName: child.tagName,
        testid: child.dataset.testid ?? null,
      })),
    );
    expect(appChildren).toEqual([{ tagName: 'SECTION', testid: 'login-gate' }]);
  });

  test('FR-7: mount clears prior children, mounts exactly one gate, updates status/error and destroy clears container', async ({
    page,
  }) => {
    await setupTestAuth(page, { authenticated: false });
    await page.goto('./');
    await expect(page.getByTestId('login-gate')).toBeVisible();

    const result = await page.evaluate(async (modulePath) => {
      const mod = await import(modulePath);
      const container = document.createElement('div');
      document.body.append(container);
      const stale = document.createElement('p');
      stale.dataset.testid = 'stale-child';
      container.append(stale);

      const controller = mod.mountLoginGate(container);
      const button = () =>
        controller.element.querySelector('[data-testid="login-button"]');
      const status = () =>
        controller.element.querySelector('[data-testid="login-status"]');
      const error = () =>
        controller.element.querySelector('[data-testid="login-error"]');

      const afterMount = {
        childCount: container.children.length,
        sameNode: container.firstElementChild === controller.element,
        tagName: controller.element.tagName,
        testid: controller.element.dataset.testid,
        ariaLabelledby: controller.element.getAttribute('aria-labelledby'),
        heading: controller.element.querySelector('h1')?.textContent ?? null,
        headingId: controller.element.querySelector('h1')?.id ?? null,
        description:
          controller.element.querySelector('p:not([data-testid])')?.textContent ??
          null,
        status: status()?.textContent ?? null,
        error: error()?.textContent ?? null,
        buttonText: button()?.textContent ?? null,
        buttonDisabled: button()?.disabled ?? null,
        staleGone: container.querySelector('[data-testid="stale-child"]') === null,
      };

      controller.setLoading(true);
      const loadingState = {
        status: status()?.textContent ?? null,
        buttonDisabled: button()?.disabled ?? null,
      };
      controller.setError({ kind: 'network' });
      const errorState = {
        status: status()?.textContent ?? null,
        error: error()?.textContent ?? null,
      };
      controller.setLoading(false);
      const idleState = {
        status: status()?.textContent ?? null,
        buttonDisabled: button()?.disabled ?? null,
      };

      const optionsController = mod.mountLoginGate(container, {
        error: { kind: 'network' },
        notice: 'expired',
        loading: true,
      });
      const optionStatus = () =>
        optionsController.element.querySelector('[data-testid="login-status"]');
      const optionError = () =>
        optionsController.element.querySelector('[data-testid="login-error"]');
      const optionButton = () =>
        optionsController.element.querySelector('[data-testid="login-button"]');
      const initialOptions = {
        status: optionStatus()?.textContent ?? null,
        error: optionError()?.textContent ?? null,
      };
      optionsController.setLoading(false);
      const afterSetLoading = {
        status: optionStatus()?.textContent ?? null,
        buttonDisabled: optionButton()?.disabled ?? null,
      };
      optionsController.setError({ kind: 'unauthorized' });
      const afterSetError = optionError()?.textContent ?? null;

      const afterSecondMount = {
        childCount: container.children.length,
        sameNode: container.firstElementChild === optionsController.element,
        firstElementConnected: controller.element.isConnected,
        gateCount: container.querySelectorAll('[data-testid="login-gate"]').length,
      };

      optionsController.destroy();
      const afterDestroy = {
        childCount: container.children.length,
        elementConnected: optionsController.element.isConnected,
      };
      container.remove();
      return {
        afterMount,
        loadingState,
        errorState,
        idleState,
        initialOptions,
        afterSetLoading,
        afterSetError,
        afterSecondMount,
        afterDestroy,
      };
    }, LOGIN_GATE_MODULE);

    expect(result.afterMount).toEqual({
      childCount: 1,
      sameNode: true,
      tagName: 'SECTION',
      testid: 'login-gate',
      ariaLabelledby: 'login-gate-heading',
      heading: 'Anmeldung erforderlich',
      headingId: 'login-gate-heading',
      description:
        'Melde dich mit deinem Hugging Face Konto an. Deine Daten werden pro Konto nur lokal in diesem Browser gespeichert.',
      status: '',
      error: '',
      buttonText: 'Mit Hugging Face anmelden',
      buttonDisabled: false,
      staleGone: true,
    });
    expect(result.loadingState).toEqual({
      status: 'Anmeldung mit Hugging Face läuft …',
      buttonDisabled: true,
    });
    expect(result.errorState).toEqual({
      status: 'Anmeldung mit Hugging Face läuft …',
      error: 'Die Anmeldung erfordert eine Internetverbindung.',
    });
    expect(result.idleState).toEqual({
      status: '',
      buttonDisabled: false,
    });
    expect(result.initialOptions).toEqual({
      status: 'Anmeldung mit Hugging Face läuft …',
      error: 'Die Anmeldung erfordert eine Internetverbindung.',
    });
    expect(result.afterSetLoading).toEqual({
      status: 'Deine Sitzung ist abgelaufen. Bitte melde dich erneut an.',
      buttonDisabled: false,
    });
    expect(result.afterSetError).toBe(
      'Deine Anmeldung ist abgelaufen. Bitte melde dich erneut an.',
    );
    expect(result.afterSecondMount).toEqual({
      childCount: 1,
      sameNode: true,
      firstElementConnected: false,
      gateCount: 1,
    });
    expect(result.afterDestroy).toEqual({
      childCount: 0,
      elementConnected: false,
    });
  });

  test('FR-7: framed gate renders guidance/direct link only and late rejection after destroy leaves detached DOM unchanged', async ({
    page,
  }) => {
    await setupTestAuth(page, { authenticated: false });
    await page.goto('./');
    await expect(page.getByTestId('login-gate')).toBeVisible();

    const result = await page.evaluate(async (modulePath) => {
      const mod = await import(modulePath);
      const framedContainer = document.createElement('div');
      document.body.append(framedContainer);
      const directCalls = [];
      const directUrl = 'http://127.0.0.1:4173/smarter-eat/?direct=1';
      const framed = mod.mountLoginGate(framedContainer, {
        framed: true,
        directUrl,
        onOpenDirect: (url) => directCalls.push(url),
      });
      const directLink = framed.element.querySelector(
        '[data-testid="login-open-direct"]',
      );
      const preventNavigation = (event) => event.preventDefault();
      framedContainer.addEventListener('click', preventNavigation, true);
      directLink.click();
      framedContainer.removeEventListener('click', preventNavigation, true);
      const framedState = {
        childCount: framedContainer.children.length,
        sameNode: framedContainer.firstElementChild === framed.element,
        guidance:
          framed.element.querySelector('[data-testid="login-framed-guidance"]')
            ?.textContent ?? null,
        directText: directLink.textContent,
        directHref: directLink.getAttribute('href'),
        directTarget: directLink.getAttribute('target'),
        directRel: directLink.getAttribute('rel'),
        loginButtonCount: framed.element.querySelectorAll(
          '[data-testid="login-button"]',
        ).length,
        directCalls,
      };
      framed.destroy();
      framedContainer.remove();

      const lateContainer = document.createElement('div');
      document.body.append(lateContainer);
      let rejectLogin;
      const pendingLogin = new Promise((resolve, reject) => {
        rejectLogin = reject;
      });
      const late = mod.mountLoginGate(lateContainer, {
        onLogin: () => pendingLogin,
      });
      const lateButton = late.element.querySelector('[data-testid="login-button"]');
      const lateStatus = late.element.querySelector('[data-testid="login-status"]');
      const lateError = late.element.querySelector('[data-testid="login-error"]');
      lateButton.click();
      const beforeReject = {
        status: lateStatus.textContent,
        error: lateError.textContent,
        buttonDisabled: lateButton.disabled,
      };
      late.destroy();
      rejectLogin(new Error('late login failure'));
      await pendingLogin.catch(() => {});
      await Promise.resolve();
      const lateState = {
        beforeReject,
        childCountAfterDestroy: lateContainer.children.length,
        elementConnected: late.element.isConnected,
        statusAfterReject: lateStatus.textContent,
        errorAfterReject: lateError.textContent,
        buttonDisabledAfterReject: lateButton.disabled,
      };
      lateContainer.remove();
      return { framedState, lateState };
    }, LOGIN_GATE_MODULE);

    expect(result.framedState).toEqual({
      childCount: 1,
      sameNode: true,
      guidance:
        'Bitte öffne smarterEat in einem neuen Tab, um dich anzumelden.',
      directText: 'In neuem Tab öffnen',
      directHref: 'http://127.0.0.1:4173/smarter-eat/?direct=1',
      directTarget: '_blank',
      directRel: 'noopener',
      loginButtonCount: 0,
      directCalls: ['http://127.0.0.1:4173/smarter-eat/?direct=1'],
    });
    expect(result.lateState).toEqual({
      beforeReject: {
        status: 'Anmeldung mit Hugging Face läuft …',
        error: '',
        buttonDisabled: true,
      },
      childCountAfterDestroy: 0,
      elementConnected: false,
      statusAfterReject: 'Anmeldung mit Hugging Face läuft …',
      errorAfterReject: '',
      buttonDisabledAfterReject: true,
    });
  });
});
