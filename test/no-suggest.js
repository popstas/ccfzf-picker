// Стенды режима ответов без подсказки `/` и `@`: её сторожит answers-suggest.test.js.
module.exports = '\nvar noteField, replyField;\nfunction suggestKeydown() { return false; }'
  + '\nfunction openAnswersSuggest() {}\nfunction paintAnswersSuggest() {}'
  // Значки проекта сторожит тот же файл.
  + '\nfunction requestWindowIcons() {}';
