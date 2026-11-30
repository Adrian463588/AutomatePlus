import { LocatorCandidate } from '@automate-plus/ir-schema';
import { rankLocators } from '@automate-plus/selector-engine';

export interface BrowserElementSnapshot {
  tagName: string;
  id?: string;
  name?: string;
  testId?: string;
  testIdAttribute?: 'data-testid' | 'data-test' | 'data-qa';
  role?: string;
  ariaLabel?: string;
  labelText?: string;
  innerText?: string;
  className?: string;
  xpath?: string;
}

export function extractElementLocators(element: BrowserElementSnapshot): LocatorCandidate[] {
  const candidates: LocatorCandidate[] = [];

  if (element.testId) {
    const attribute = element.testIdAttribute;
    if (attribute === 'data-test' || attribute === 'data-qa') {
      const value = element.testId.replace(/[\u0000-\u001f\u007f"\\]/gu,
        (character) => '\\' + character.codePointAt(0)!.toString(16) + ' ');
      candidates.push({ strategy: 'css', value: '[' + attribute + '="' + value + '"]', score: 100 });
    } else {
      candidates.push({ strategy: 'testId', value: element.testId, score: 100 });
    }
  }

  if (element.role) {
    candidates.push({
      strategy: 'role',
      role: element.role,
      name: element.ariaLabel?.trim() || element.innerText?.trim().slice(0, 30) || undefined,
      value: element.role,
      score: 90,
    });
  }

  if (element.labelText) {
    candidates.push({ strategy: 'label', value: element.labelText.trim(), score: 80 });
  }

  if (element.id) {
    candidates.push({ strategy: 'id', value: element.id, score: 75 });
  }

  if (element.name) {
    candidates.push({ strategy: 'name', value: element.name, score: 70 });
  }

  if (element.innerText && element.innerText.trim().length > 0 && element.innerText.trim().length < 40) {
    candidates.push({ strategy: 'text', value: element.innerText.trim(), score: 65 });
  }

  if (element.id) {
    candidates.push({ strategy: 'css', value: `#${element.id}`, score: 50 });
  } else if (element.className) {
    const firstClass = element.className.split(' ').filter(Boolean)[0];
    if (firstClass) {
      candidates.push({ strategy: 'css', value: `${element.tagName.toLowerCase()}.${firstClass}`, score: 45 });
    }
  }

  if (element.xpath) {
    candidates.push({ strategy: 'xpath', value: element.xpath, score: 20 });
  }

  return rankLocators(candidates, 'web');
}

export const ELEMENT_SNAPSHOT_SCRIPT = `
(element => {
  if (!element) return undefined;
  const actionable = element.closest && element.closest('button, a[href], input, textarea, select, [role], [contenteditable="true"]') || element;
  const labels = actionable.labels ? Array.from(actionable.labels).map(label => label.innerText).filter(Boolean) : [];
  const explicitRole = actionable.getAttribute('role') || undefined;
  const inputType = (actionable.getAttribute('type') || '').toLowerCase();
  const implicitRole = explicitRole || (
    actionable.tagName === 'BUTTON' ? 'button' :
    actionable.tagName === 'A' && actionable.hasAttribute('href') ? 'link' :
    actionable.tagName === 'TEXTAREA' ? 'textbox' :
    actionable.tagName === 'SELECT' ? 'combobox' :
    actionable.tagName === 'INPUT' && ['button', 'submit', 'reset'].includes(inputType) ? 'button' :
    actionable.tagName === 'INPUT' && inputType === 'checkbox' ? 'checkbox' :
    actionable.tagName === 'INPUT' && inputType === 'radio' ? 'radio' :
    actionable.tagName === 'INPUT' ? 'textbox' :
    undefined
  );
  const labelledBy = (actionable.getAttribute('aria-labelledby') || '').split(/\\s+/).filter(Boolean)
    .map(id => document.getElementById(id)?.textContent || '').join(' ').trim();
  const accessibleName = actionable.getAttribute('aria-label') || labelledBy || labels.join(' ').trim() ||
    (typeof actionable.innerText === 'string' ? actionable.innerText.trim().slice(0, 120) : undefined);
  const testIdAttribute = ['data-testid', 'data-test', 'data-qa'].find(name => actionable.getAttribute(name));
  return {
    tagName: actionable.tagName,
    id: actionable.id || undefined,
    name: actionable.getAttribute('name') || undefined,
    testId: testIdAttribute ? actionable.getAttribute(testIdAttribute) : undefined,
    testIdAttribute,
    role: implicitRole,
    ariaLabel: accessibleName,
    labelText: labels.join(' ').trim() || undefined,
    innerText: typeof actionable.innerText === 'string' ? actionable.innerText : undefined,
    className: typeof actionable.className === 'string' ? actionable.className : undefined,
    xpath: (() => {
      if (actionable.id) return '//*[@id="' + actionable.id + '"]';
      if (actionable === document.body) return '/html/body';
      let index = 0;
      let sibling = actionable;
      while (sibling && sibling.previousElementSibling) {
        sibling = sibling.previousElementSibling;
        if (sibling.tagName === actionable.tagName) index += 1;
      }
      return actionable.parentElement
        ? '//' + actionable.tagName.toLowerCase() + '[' + (index + 1) + ']'
        : undefined;
    })()
  };
})
`;

export const INJECTED_RECORDING_SCRIPT = `
(function() {
  if (window.__automatePlusInjected) return;
  window.__automatePlusInjected = true;

  let pendingClick;
  let clickTimer;
  let pendingEdit;
  let dragSource;
  const secretFields = new WeakSet();

  function actionableElement(target) {
    if (!target || !target.tagName) return undefined;
    return target.closest && target.closest('button, a[href], input, textarea, select, [role], [contenteditable="true"]') || target;
  }

  function implicitRole(element) {
    const explicitRole = element.getAttribute('role');
    if (explicitRole) return explicitRole;
    const inputType = (element.getAttribute('type') || '').toLowerCase();
    if (element.tagName === 'BUTTON' || (element.tagName === 'INPUT' && ['button', 'submit', 'reset'].includes(inputType))) return 'button';
    if (element.tagName === 'A' && element.hasAttribute('href')) return 'link';
    if (element.tagName === 'TEXTAREA' || element.tagName === 'INPUT') return inputType === 'checkbox' ? 'checkbox' : inputType === 'radio' ? 'radio' : 'textbox';
    if (element.tagName === 'SELECT') return 'combobox';
    return undefined;
  }

  function accessibleName(element, labels) {
    const labelledBy = (element.getAttribute('aria-labelledby') || '').split(/\\s+/).filter(Boolean)
      .map(function(id) { const labelled = document.getElementById(id); return labelled ? labelled.textContent || '' : ''; }).join(' ').trim();
    return element.getAttribute('aria-label') || labelledBy || labels.join(' ').trim() ||
      (typeof element.innerText === 'string' ? element.innerText.trim().slice(0, 120) : undefined);
  }

  function getXPath(element) {
    if (!element) return undefined;
    if (element.id) return '//*[@id="' + element.id + '"]';
    if (element === document.body) return '/html/body';
    let index = 0;
    let sibling = element;
    while (sibling && sibling.previousElementSibling) {
      sibling = sibling.previousElementSibling;
      if (sibling.tagName === element.tagName) index += 1;
    }
    return element.parentElement
      ? element.parentElement.tagName.toLowerCase() + '/' + element.tagName.toLowerCase() + '[' + (index + 1) + ']'
      : undefined;
  }

  function snapshot(element) {
    if (!element || !element.tagName) return undefined;
    const actionable = actionableElement(element);
    const labels = actionable.labels ? Array.from(actionable.labels).map(label => label.innerText).filter(Boolean) : [];
    const testIdAttribute = ['data-testid', 'data-test', 'data-qa'].find(name => actionable.getAttribute(name));
    return {
      tagName: actionable.tagName,
      id: actionable.id || undefined,
      name: actionable.getAttribute('name') || undefined,
      testId: testIdAttribute ? actionable.getAttribute(testIdAttribute) : undefined,
      testIdAttribute,
      role: implicitRole(actionable),
      ariaLabel: accessibleName(actionable, labels),
      labelText: labels.join(' ').trim() || undefined,
      innerText: typeof actionable.innerText === 'string' ? actionable.innerText : undefined,
      className: typeof actionable.className === 'string' ? actionable.className : undefined,
      xpath: getXPath(actionable)
    };
  }

  function reportAction(actionType, element, value, extra) {
    const observedElement = actionableElement(element);
    const data = Object.assign({
      actionType,
      value,
      element: snapshot(observedElement),
      timestamp: Date.now()
    }, extra || {});
    const report = window.__automatePlusReportAction || window.onAutomatePlusAction;
    if (typeof report === 'function') {
      return Promise.resolve(report(JSON.stringify(data))).catch(function() {});
    }
  }

  function isTextField(element) {
    if (!element) return false;
    if (element.tagName === 'TEXTAREA') return true;
    if (element.tagName !== 'INPUT') return false;
    return !['checkbox', 'radio', 'file', 'button', 'submit', 'reset'].includes((element.type || '').toLowerCase());
  }

  function flushEdit() {
    const target = pendingEdit;
    pendingEdit = undefined;
    if (!target) return;
    const empty = !target.value;
    const secretInput = secretFields.has(target);
    return reportAction(empty ? 'clear' : 'fill', target, secretInput ? undefined : String(target.value), { secretInput });
  }

  function flushClick() {
    clearTimeout(clickTimer);
    const target = pendingClick;
    pendingClick = undefined;
    if (target) return reportAction('click', target);
  }

  window.__automatePlusFlushRecording = function() {
    return Promise.all([flushEdit(), flushClick()]);
  };
  window.addEventListener('pagehide', window.__automatePlusFlushRecording, true);

  document.addEventListener('click', function(event) {
    const target = actionableElement(event.target);
    if (!target) return;
    flushEdit();
    const control = target.closest('label')?.control || target;
    if (['checkbox', 'radio'].includes(control.type)) {
      flushClick();
      return;
    }
    if (event.detail > 1 && pendingClick === target) return;
    flushClick();
    pendingClick = target;
    clickTimer = setTimeout(flushClick, 250);
  }, true);

  document.addEventListener('dblclick', function(event) {
    const target = event.target;
    if (!target) return;
    clearTimeout(clickTimer);
    pendingClick = undefined;
    reportAction('doubleClick', target);
  }, true);

  document.addEventListener('contextmenu', function(event) {
    if (event.target) reportAction('rightClick', event.target);
  }, true);

  document.addEventListener('mouseover', function(event) {
    const target = event.target;
    if (!target || (event.relatedTarget && target.contains && target.contains(event.relatedTarget))) return;
    reportAction('hover', target);
  }, true);

  document.addEventListener('input', function(event) {
    const target = event.target;
    if (!target) return;
    if (isTextField(target)) {
      if (target.type === 'password' || /password|one-time-code/i.test(target.autocomplete || '')
        || /password|passcode|passwd/i.test(target.id + ' ' + target.name)) secretFields.add(target);
      flushClick();
      if (pendingEdit && pendingEdit !== target) flushEdit();
      pendingEdit = target;
    }
  }, true);

  document.addEventListener('change', function(event) {
    const target = event.target;
    if (!target) return;
    const tagName = target.tagName;
    const type = (target.type || '').toLowerCase();
    if (target === pendingEdit) flushEdit();
    if (type === 'checkbox' || type === 'radio' || tagName === 'SELECT') flushClick();
    if (type === 'checkbox' || type === 'radio') {
      reportAction('check', target, target.checked ? 'checked' : 'unchecked');
      return;
    }
    if (type === 'file') {
      const files = target.files ? Array.from(target.files).map(file => file.name) : [];
      reportAction('fileChooser', target, files.join('\\n'), { filePaths: files });
      return;
    }
    if (tagName === 'SELECT') {
      const selected = Array.from(target.selectedOptions).map(option => option.value);
      reportAction('select', target, target.multiple ? JSON.stringify(selected) : target.value,
        target.multiple ? { description: 'browserEvent:multiSelect' } : undefined);
    }
  }, true);

  document.addEventListener('keydown', function(event) {
    const target = actionableElement(event.target);
    if (!target || event.isComposing || ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'NumLock', 'ScrollLock'].includes(event.key)) return;
    if (isTextField(target) && (Array.from(event.key).length === 1 || ['Backspace', 'Delete'].includes(event.key))) return;
    const nativeClick = target.matches('button, input[type=button], input[type=submit], input[type=reset]');
    const nativeCheck = target.matches('input[type=checkbox], input[type=radio]');
    if ((event.key === 'Enter' && (nativeClick || target.matches('a[href]'))) ||
        (event.key === ' ' && (nativeClick || nativeCheck))) return;
    flushClick();
    flushEdit();
    reportAction('keyboard', target, event.key);
  }, true);

  document.addEventListener('wheel', function(event) {
    reportAction('scroll', event.target, undefined, {
      deltaX: event.deltaX,
      deltaY: event.deltaY
    });
  }, { capture: true, passive: true });

  document.addEventListener('dragstart', function(event) {
    dragSource = event.target;
  }, true);

  document.addEventListener('drop', function(event) {
    if (!dragSource || !event.target) return;
    reportAction('dragAndDrop', dragSource, undefined, {
      dragTarget: {
        element: snapshot(event.target),
        coordinates: { x: event.clientX, y: event.clientY }
      }
    });
    dragSource = undefined;
  }, true);

  window.__automatePlusRecordAssertion = function(assertion) {
    const data = assertion || {};
    reportAction('assertion', data.element, data.expected || data.expectedValue, {
      assertion: {
        type: data.type || data.kind || 'text',
        expected: data.expected || data.expectedValue,
        attributeName: data.attributeName
      }
    });
  };
})();
`;
