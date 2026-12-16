import { destination } from './address.js';

const form = document.querySelector('form');
const input = form.elements.query;
const button = form.querySelector('button');
const fullHint = input.placeholder;
const compact = matchMedia('(max-width: 380px)');
const narrow = matchMedia('(max-width: 144px)');
function updateHint() {
  input.placeholder = narrow.matches ? 'Search' : compact.matches ? 'Search Google' : fullHint;
}
compact.addEventListener('change', updateHint);
narrow.addEventListener('change', updateHint);
updateHint();

form.addEventListener('click', event => {
  if (event.target !== input && !button.contains(event.target)) input.focus();
});
input.addEventListener('input', () => {
  input.setCustomValidity('');
  button.disabled = !input.value.trim();
});
form.addEventListener('submit', event => {
  event.preventDefault();
  const url = destination(input.value);
  if (url) location.assign(url);
  else if (input.value.trim()) {
    input.setCustomValidity('Check the address and port.');
    input.reportValidity();
  }
});
