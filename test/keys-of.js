// Клавиши кадра режима ответов: они под иконкой `?`, по строке на клавишу.
// Склеены обратно через ' · ', как наборы в picker-answers.js.
module.exports = html => (html.match(/class="ask-help" role="img" title="([^"]*)"/)?.[1] || '').split('\n').join(' · ');
