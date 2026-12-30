const all = (selector, root = document) => [...root.querySelectorAll(selector)];
const get = (selector) => document.querySelector(selector);

// Without this script all commands show, one below the other.
for (const choice of all('.choice')) {
  const buttons = all('.pills button', choice);
  const commands = all('.command', choice);
  const show = (selected) => {
    buttons.forEach((button, i) => {
      button.setAttribute('aria-pressed', String(i === selected));
    });
    commands.forEach((command, i) => {
      command.hidden = i !== selected;
    });
  };
  buttons.forEach((button, i) => {
    button.onclick = () => show(i);
  });
  choice.querySelector('.pills').hidden = false;
  show(0);
}

const links = get('#links');
const menuButton = get('#menu');
const menu = (open) => {
  links.classList.toggle('open', open);
  if (open) links.querySelector('a').focus();
  menuButton.setAttribute('aria-expanded', String(open));
};
document.addEventListener('click', (event) => {
  menu(Boolean(event.target.closest('#menu')) && !links.classList.contains('open'));
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !links.classList.contains('open')) return;
  menu(false);
  menuButton.focus();
});

let timeout;
for (const button of all('.copy'))
  button.onclick = async () => {
    const source = button.closest('.code, .example').querySelector('code, blockquote');
    const status = get('#status');
    try {
      await navigator.clipboard.writeText(source.textContent);
      status.textContent = 'Copied!';
    } catch {
      getSelection().selectAllChildren(source);
      status.textContent = 'Selected. Copy manually.';
    }
    clearTimeout(timeout);
    timeout = setTimeout(() => {
      status.textContent = '';
    }, 2000);
  };
document.body.classList.add('ready');
