import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(
  new URL('../public/js/sizing.js', import.meta.url),
  'utf8'
).replace(/^import .*;\r?$/gm, '');

function browser() {
  const listeners = new Map();
  let completed = false;
  let created = 0;
  const children = [];

  function element(tag) {
    return {
      tagName: tag.toUpperCase(),
      children: [],
      dataset: {},
      events: new Map(),
      value: '',
      checked: false,
      disabled: false,
      textContent: '',
      classList: { toggle() {} },
      append(...items) {
        for (const item of items) {
          if (typeof item === 'object' && item !== null) {
            this.children.push(item);
          } else {
            this.textContent += String(item);
          }
        }
      },
      replaceChildren(...items) {
        this.children = [];
        this.textContent = '';
        this.append(...items);

        if (this.tagName === 'SELECT') {
          this.value = this.children[0]?.value ?? '';
        }
      },
      addEventListener(type, callback) {
        this.events.set(type, callback);
      },
      querySelectorAll(selector) {
        const found = [];

        const match = (node) => {
          if (selector === 'input[type="text"]') {
            return node.tagName === 'INPUT' && node.type === 'text';
          }
          if (selector === 'input[type="checkbox"]') {
            return node.tagName === 'INPUT' && node.type === 'checkbox';
          }
          return node.tagName === selector.toUpperCase();
        };

        const walk = (node) => {
          for (const child of node.children) {
            if (match(child)) found.push(child);
            walk(child);
          }
        };

        walk(this);
        return found;
      },
      querySelector(selector) {
        return this.querySelectorAll(selector)[0] ?? null;
      },
      focus() {}
    };
  }

  const root = element('section');
  root.append(element('h2'));

  const emit = () => {
    for (const callback of listeners.get('data') ?? []) {
      callback({
        detail: {
          members: [],
          tasks: [{
            id: 'p',
            title: '큰 작업',
            parentId: null,
            status: completed ? 'DONE' : 'DOING',
            hours: null,
            assigneeId: null
          }, ...children]
        }
      });
    }
  };

  const context = vm.createContext({
    document: {
      createElement: element,
      querySelector: (selector) =>
        selector === '#breakdown' ? root : null,
      addEventListener(type, callback) {
        const callbacks = listeners.get(type) ?? [];
        callbacks.push(callback);
        listeners.set(type, callbacks);
      }
    },
    localStorage: {
      getItem: () => null,
      setItem() {}
    },
    savedRoom: () => null,
    refresh: async () => emit(),
    api: async (path) => {
      if (path === '/api/breakdown') {
        return {
          source: 'ai',
          subtasks: ['세부 작업']
        };
      }

      if (completed) {
        throw Object.assign(
          new Error(
            '완료된 작업은 나눌 수 없습니다. 완료를 해제한 뒤 다시 시도해 주세요.'
          ),
          { code: 'PARENT_TASK_DONE' }
        );
      }

      created += 1;
      children.push({
        id: `c${created}`,
        parentId: 'p',
        status: 'TODO'
      });

      return children.at(-1);
    }
  });

  vm.runInContext(source, context);
  emit();

  return {
    root,
    created: () => created,
    setCompleted(value) {
      completed = value;
    },
    emit
  };
}

test('부모 완료 오류는 전용 안내·등록 중지를 표시하고 완료 해제 후 다시 등록한다', async () => {
  const b = browser();

  await b.root.querySelector('form').events.get('submit')({
    preventDefault() {}
  });

  const register = b.root.querySelectorAll('button')
    .find((button) => button.textContent === '고른 1개 등록');

  assert.ok(register);

  b.setCompleted(true);
  await register.events.get('click')();

  const error = b.root.querySelectorAll('p')
    .find((node) => node.role === 'alert' && node.textContent);

  assert.equal(
    error.textContent,
    '완료된 작업은 나눌 수 없습니다. 완료를 해제한 뒤 다시 시도해 주세요.'
  );
  assert.equal(register.textContent, '완료 해제 후 등록');
  assert.equal(register.disabled, true);
  assert.equal(b.root.querySelector('select').disabled, false);
  assert.equal(b.created(), 0);

  b.setCompleted(false);
  b.emit();

  assert.equal(register.disabled, false);

  await register.events.get('click')();

  assert.equal(b.created(), 1);
});
