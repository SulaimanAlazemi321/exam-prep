"use strict";

const moduleLinks = [...document.querySelectorAll("[data-module]")];
const sectionLinks = [...document.querySelectorAll("[data-section]")];
const moduleTitle = document.querySelector("#module-title");
const main = document.querySelector("#main");
const assessmentLists = [...document.querySelectorAll("[data-assessment-list]")];
const emptySection = document.querySelector("#empty-section");
const quizContent = document.querySelector("#quiz-content");
const quizStatus = document.querySelector("#quiz-status");
const retryQuiz = document.querySelector("#retry-quiz");
const quizLinks = new Map(
  [...document.querySelectorAll("[data-quiz-route]")].map(link => [link.dataset.quizRoute, link])
);
const quizRequests = new Map();
const mathJaxUrl = new URL("vendor/mathjax/tex-chtml-full.js", document.currentScript.src).href;
const typesetPanels = new WeakSet();
let mathReady;
let mathQueue = Promise.resolve();
let activeQuiz;
let routeVersion = 0;
let focusedQuiz;
let fullscreenPending = false;

function showQuizFocus(panel) {
  if (focusedQuiz) focusedQuiz.querySelector(".quiz-fullscreen").textContent = "Full screen";
  if (panel) panel.querySelector(".quiz-fullscreen").textContent = "Exit full screen";
  focusedQuiz = panel;
  document.body.classList.toggle("quiz-focus", Boolean(panel));
}

function leaveQuizFocus() {
  showQuizFocus(undefined);
  if (document.fullscreenElement === document.documentElement) {
    document.exitFullscreen().catch(() => {});
  }
}

document.addEventListener("fullscreenchange", event => {
  if (event.target === document.documentElement && !document.fullscreenElement) {
    showQuizFocus(undefined);
  }
});

document.addEventListener("keydown", event => {
  if (event.key === "Escape" && focusedQuiz && !document.fullscreenElement) {
    const button = focusedQuiz.querySelector(".quiz-fullscreen");
    leaveQuizFocus();
    button.focus();
  }
});

function markCurrent(links, currentLink) {
  for (const link of links) {
    link.parentElement.classList.toggle("active", link === currentLink);
    if (link === currentLink) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  }
}

function typesetQuiz(panel) {
  if (typesetPanels.has(panel)) return;
  typesetPanels.add(panel);
  if (!mathReady) {
    window.MathJax = {
      tex: { inlineMath: [["\\(", "\\)"]], displayMath: [["\\[", "\\]"]] },
      startup: { typeset: false }
    };
    mathReady = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = mathJaxUrl;
      script.addEventListener("load", () => resolve(window.MathJax.startup.promise), { once: true });
      script.addEventListener("error", reject, { once: true });
      document.head.append(script);
    });
  }
  // MathJax shares rendering state between panels, so typeset them in sequence.
  mathQueue = mathQueue.then(async () => {
    await mathReady;
    await window.MathJax.typesetPromise([panel]);
  }).catch(error => {
    console.error("Could not render quiz equations.", error);
  });
}

function loadQuiz(hash, link, quizId) {
  if (!quizRequests.has(hash)) {
    const request = (async () => {
      const response = await fetch(link.href);
      if (!response.ok) throw new Error("Quiz request failed.");
      const source = new DOMParser().parseFromString(await response.text(), "text/html");
      const panel = source.querySelector(".quiz-panel");
      if (!panel || panel.dataset.quiz !== quizId) throw new Error("Quiz panel is missing.");
      panel.querySelector(".back-link").href = hash.slice(0, hash.lastIndexOf("/"));
      panel.hidden = true;
      initializeQuiz(panel);
      quizContent.append(panel);
      return panel;
    })().catch(error => {
      quizRequests.delete(hash);
      throw error;
    });
    quizRequests.set(hash, request);
  }
  return quizRequests.get(hash);
}

async function renderRoute(moveFocus) {
  const hash = location.hash;
  if (hash === "#main") return;
  const version = ++routeVersion;
  const [moduleId, sectionId, quizId] = hash.slice(1).split("/");
  const moduleLink = moduleLinks.find(link => link.dataset.module === moduleId) ?? moduleLinks[2];
  const sectionLink = sectionLinks.find(link => link.dataset.section === sectionId) ?? sectionLinks[0];
  const sectionRoute = "#" + moduleLink.dataset.module + "/" + sectionLink.dataset.section;
  const assessmentList = assessmentLists.find(list => list.dataset.assessmentList === sectionRoute);
  const quizLink = quizLinks.get(hash);
  const assessmentName = sectionLink.dataset.section === "exam" ? "exam" : "quiz";

  if (focusedQuiz && focusedQuiz.dataset.quiz !== quizId) leaveQuizFocus();
  if (activeQuiz) activeQuiz.hidden = true;
  activeQuiz = undefined;
  markCurrent(moduleLinks, moduleLink);
  markCurrent(sectionLinks, sectionLink);
  moduleTitle.textContent = moduleLink.textContent;
  document.title = moduleLink.textContent + " | Exam Prep";
  for (const link of sectionLinks) {
    link.href = "#" + moduleLink.dataset.module + "/" + link.dataset.section;
  }
  for (const list of assessmentLists) list.hidden = list !== assessmentList || Boolean(quizLink);
  emptySection.hidden = Boolean(assessmentList);
  emptySection.textContent = sectionLink.dataset.section === "exam" ? "No exams yet." : "No quizzes yet.";
  quizStatus.hidden = true;
  retryQuiz.hidden = true;

  if (!quizLink) {
    if (moveFocus) moduleTitle.focus();
    return;
  }
  if (quizLink.hasAttribute("data-standalone") || location.protocol === "file:") {
    location.replace(quizLink.href);
    return;
  }

  if (!quizRequests.has(hash)) {
    quizStatus.textContent = `Loading ${assessmentName}…`;
    quizStatus.hidden = false;
  }
  try {
    const panel = await loadQuiz(hash, quizLink, quizId);
    if (version !== routeVersion) return;
    activeQuiz = panel;
    panel.hidden = false;
    quizStatus.hidden = true;
    typesetQuiz(panel);
    if (moveFocus) panel.querySelector("h2").focus();
  } catch {
    if (version !== routeVersion) return;
    quizStatus.textContent = `Could not load this ${assessmentName}.`;
    retryQuiz.textContent = `Retry loading ${assessmentName}`;
    quizStatus.hidden = false;
    retryQuiz.hidden = false;
    if (moveFocus) retryQuiz.focus();
  }
}

const points = new Intl.NumberFormat("en", { maximumFractionDigits: 3 });

function scoreChoices(question) {
  const options = [...question.querySelectorAll("input")];
  const correctCount = options.filter(option => option.hasAttribute("data-correct")).length;
  let selectedCount = 0;
  let netCorrect = 0;
  for (const option of options) {
    const correct = option.hasAttribute("data-correct");
    if (option.checked) {
      selectedCount += 1;
      netCorrect += correct ? 1 : -1;
    }

    const choice = option.closest(".choice");
    choice.classList.toggle("correct-choice", correct);
    if (correct || option.checked) {
      const mark = document.createElement("span");
      mark.className = "choice-mark";
      mark.textContent = correct ? (option.checked ? "Correct" : "Correct answer") : "Incorrect";
      choice.append(mark);
    }
    option.disabled = true;
  }

  // For select-all questions, each correct selection earns one share and each
  // incorrect selection subtracts one share. The question cannot score below zero.
  return { score: Math.max(0, netCorrect / correctCount), answered: selectedCount > 0 };
}

function scoreInput(input) {
  input.disabled = true;
  if (input.type === "text") {
    const normalize = value => value.trim().toLowerCase().replace(/\s+/g, " ").replace(/[.!?]+$/, "");
    const value = normalize(input.value);
    return {
      score: Number(value === normalize(input.dataset.answer)),
      answered: value !== ""
    };
  }
  const value = input.valueAsNumber;
  return {
    score: Number(value === Number(input.dataset.answer)),
    answered: Number.isFinite(value)
  };
}

function scoreWritten(inputs) {
  const results = Array.from(inputs, scoreInput);
  return {
    score: results.reduce((total, result) => total + result.score, 0) / results.length,
    answered: results.some(result => result.answered)
  };
}

function scoreSelections(controls, requireAll) {
  let correctCount = 0;
  let answered = false;
  for (const control of controls) {
    correctCount += Number(control.value === control.dataset.answer);
    answered ||= control.value !== "";
    control.disabled = true;
  }
  const score = requireAll ? Number(correctCount === controls.length) : correctCount / controls.length;
  return { score, answered };
}

function scoreQuestion(question) {
  const writtenInputs = question.querySelectorAll("input[data-answer]");
  const selectControls = question.querySelectorAll("select[data-answer]");
  const { score, answered } = selectControls.length
    ? scoreSelections(selectControls, question.hasAttribute("data-ordering"))
    : writtenInputs.length ? scoreWritten(writtenInputs) : scoreChoices(question);
  question.classList.toggle("incorrect-question", answered && score < 1);
  const note = answered ? "" : " · Unanswered";
  question.querySelector(".question-score").textContent = `${points.format(score)} / 1 point${note}`;
  question.querySelector(".question-feedback").hidden = false;
  return score;
}

function sourceText(element) {
  const copy = element.cloneNode(true);
  for (const control of copy.querySelectorAll("select")) control.remove();
  for (const lineBreak of copy.querySelectorAll("br")) lineBreak.replaceWith("\n");
  return copy.textContent.trim();
}

function questionCopyText(question) {
  const blocks = question.querySelectorAll(
    ":scope > :is(legend, p, div, ul, ol, pre, label):not(.choices, .question-feedback)"
  );
  const parts = [...blocks].map(block => {
    if (block.matches("ul, ol")) {
      return [...block.children].map((item, index) => {
        const label = block.type === "A" ? String.fromCharCode(65 + index) : index + 1;
        return (block.matches("ol") ? label + ". " : "- ") + sourceText(item);
      }).join("\n");
    }
    return sourceText(block);
  });
  const choices = [...question.querySelectorAll(".choices .choice")];
  if (choices.length) {
    parts.push(choices.map((choice, index) =>
      String.fromCharCode(65 + index) + ". " + sourceText(choice)
    ).join("\n"));
  }
  return parts.join("\n\n");
}

function copyToolbar(label, getText, draftLabel, getDraftText) {
  const toolbar = document.createElement("div");
  toolbar.className = "question-copy";
  const status = document.createElement("span");
  status.setAttribute("role", "status");
  let manualCopy;
  let statusTimeout;

  async function copy(text) {
    window.clearTimeout(statusTimeout);
    try {
      await navigator.clipboard.writeText(text);
      if (manualCopy) manualCopy.hidden = true;
      status.textContent = "Copied";
      statusTimeout = window.setTimeout(() => { status.textContent = ""; }, 2500);
    } catch {
      if (!manualCopy) {
        manualCopy = document.createElement("textarea");
        manualCopy.className = "form-control question-copy-text";
        manualCopy.readOnly = true;
        manualCopy.rows = 4;
        manualCopy.setAttribute("aria-label", "Text to copy");
        toolbar.after(manualCopy);
      }
      manualCopy.value = text;
      manualCopy.hidden = false;
      status.textContent = "Text selected for manual copy.";
      manualCopy.focus();
      manualCopy.select();
    }
  }

  function addButton(title, read) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn btn-default btn-xs";
    button.textContent = title;
    button.addEventListener("click", () => copy(read()));
    toolbar.append(button);
  }
  addButton(label, getText);
  if (getDraftText) addButton(draftLabel, getDraftText);
  toolbar.append(status);
  return toolbar;
}

function addQuestionCopyButton(question) {
  // Capture the source before MathJax replaces it with rendered equations.
  const text = questionCopyText(question);
  question.querySelector(".question-feedback").before(copyToolbar("Copy question", () => text));
}

function initializeWrittenQuiz(panel) {
  const questions = [...panel.querySelectorAll(".question")];
  const items = questions.map(question => {
    const text = questionCopyText(question);
    const draft = question.querySelector(".written-answer textarea");
    // Keep the original maths for copying, including choices moved on a sorting board.
    const bank = question.querySelector('ol[type="A"]');
    const options = bank ? [...bank.children].map(sourceText) : [];
    const controls = [...question.querySelectorAll("select")];
    if (question.querySelector(".matching-prompts")) initializeSorting(question);
    const withDraft = () => {
      const lines = [];
      controls.forEach((control, index) => {
        if (control.value) lines.push((index + 1) + ". " + options[control.selectedIndex - 1]);
      });
      if (draft.value.trim()) lines.push(draft.value);
      return lines.length ? text + "\n\nMy answer:\n" + lines.join("\n") : text;
    };
    question.append(copyToolbar("Copy question", () => text, "Copy question and my draft", withDraft));
    return { text, withDraft };
  });
  questions[0].before(copyToolbar(
    "Copy all questions", () => items.map(item => item.text).join("\n\n"),
    "Copy all with my drafts", () => items.map(item => item.withDraft()).join("\n\n")
  ));
}

// Use the original selects as the answer state for both input modes and grading.
function initializeSorting(question) {
  const prompts = question.querySelector(".matching-prompts");
  const options = question.querySelector('ol[type="A"]');
  const controls = [...prompts.querySelectorAll("select")];
  const labels = [...prompts.querySelectorAll("label")].map(label => label.textContent);
  const answers = [...options.children].map(item => item.textContent);
  // Categorisation has several prompts per category. Matches and positions are one-to-one.
  const grouped = labels.length > answers.length;
  const letters = answers.map((_, i) => String.fromCharCode(65 + i));
  const numbered = labels.map((label, i) => (i + 1) + ". " + label);
  const lettered = answers.map((answer, i) => letters[i] + ". " + answer);

  function button(className, text) {
    const element = document.createElement("button");
    element.type = "button";
    element.className = className;
    element.textContent = text;
    return element;
  }

  const toggle = button("btn btn-default btn-sm sort-toggle", "Use dropdowns");
  const board = document.createElement("div");
  board.className = grouped ? "sort-board" : "sort-board pairs";
  const hint = document.createElement("p");
  hint.className = "sort-hint";
  hint.setAttribute("role", "status");
  const targets = document.createElement("div");
  targets.className = grouped ? "sort-targets categories" : "sort-targets";
  board.append(hint, targets);
  options.before(toggle, board);
  options.hidden = prompts.hidden = true;

  let selected;
  function select(card) {
    selected = card;
    for (const item of cards) item.setAttribute("aria-pressed", String(item === card));
    hint.textContent = card
      ? "Choose a destination or select Possible answers to put the item back."
      : "Drag an answer into a box, or select an answer and then a destination.";
  }

  function zone(title, index) {
    const container = document.createElement("div");
    container.className = "sort-zone";
    const destination = button("sort-destination", title);
    container.append(destination);
    container.addEventListener("click", event => {
      if (selected && !event.target.closest(".sort-card")) place(selected, index);
    });
    return container;
  }

  const zones = (grouped ? lettered : numbered).map(zone);
  targets.append(...zones);
  const bank = zone("Possible answers", -1);
  bank.classList.add("sort-bank");
  board.append(bank);

  function place(card, index) {
    if (controls[0].disabled) return;
    const item = cards.indexOf(card);
    if (grouped) {
      controls[item].value = letters[index] ?? "";
    } else {
      // Moving onto an occupied position swaps the two answers.
      const previous = controls.find(control => control.value === letters[item]);
      if (previous) previous.value = controls[index]?.value ?? "";
      if (index !== -1) controls[index].value = letters[item];
    }
    render();
    card.focus({ preventScroll: true });
  }

  const cards = (grouped ? numbered : lettered).map(text => {
    const card = button("sort-card", text);
    card.addEventListener("click", () => select(selected === card ? null : card));
    return card;
  });
  board.addEventListener("keydown", event => {
    if (event.key === "Escape") select(null);
  });

  function render(reset = false) {
    if (reset) {
      // Reset events fire before the browser restores the original select values.
      for (const control of controls) control.value = "";
    }
    const graded = controls[0].disabled;
    select(null);
    hint.hidden = graded;
    for (const destination of board.querySelectorAll(".sort-destination")) destination.disabled = graded;
    cards.forEach((card, i) => {
      const index = grouped ? letters.indexOf(controls[i].value)
        : controls.findIndex(control => control.value === letters[i]);
      (zones[index] ?? bank).append(card);
      card.disabled = graded;
      const control = controls[grouped ? i : index];
      const correct = control && control.value === control.dataset.answer;
      card.classList.toggle("placed-correct", graded && Boolean(correct));
      card.classList.toggle("placed-wrong", graded && !correct);
    });
  }

  toggle.addEventListener("click", () => {
    board.hidden = !board.hidden;
    options.hidden = prompts.hidden = !board.hidden;
    toggle.textContent = board.hidden ? "Use drag and drop" : "Use dropdowns";
    render();
  });
  if (!grouped) {
    for (const control of controls) {
      control.addEventListener("change", () => {
        for (const other of controls) {
          if (other !== control && other.value === control.value) other.value = "";
        }
      });
    }
  }
  render();
  enableCardDragging(board, [bank, ...zones], place);
  return render;
}

// Pointer capture keeps mouse, pen and touch drags inside the current question.
function enableCardDragging(board, zones, place) {
  let drag;
  let suppressClick = false;
  function destinationAt(x, y) {
    const target = document.elementFromPoint(x, y)?.closest(".sort-zone");
    return zones.includes(target) ? target : null;
  }
  function track() {
    const { x, y, ghost } = drag;
    ghost.style.left = x + "px";
    ghost.style.top = y + "px";
    const edge = 55;
    if (y < edge || y > innerHeight - edge) window.scrollBy(0, y < edge ? -10 : 10);
    const target = destinationAt(x, y);
    if (drag.target !== target) {
      drag.target?.classList.remove("drag-over");
      target?.classList.add("drag-over");
      drag.target = target;
    }
    drag.frame = requestAnimationFrame(track);
  }
  board.addEventListener("pointerdown", event => {
    suppressClick = false;
    const card = event.target.closest(".sort-card");
    if (!card || card.disabled || drag || event.button !== 0 || !event.isPrimary) return;
    card.setPointerCapture(event.pointerId);
    drag = { card, id: event.pointerId, x: event.clientX, y: event.clientY };
  });
  board.addEventListener("pointermove", event => {
    if (event.pointerId !== drag?.id) return;
    if (!drag.ghost && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (!drag.ghost) {
      drag.ghost = drag.card.cloneNode(true);
      drag.ghost.classList.add("sort-ghost");
      drag.ghost.setAttribute("aria-hidden", "true");
      drag.ghost.tabIndex = -1;
      document.body.append(drag.ghost);
      track();
    }
  });
  function finish(event) {
    if (event.pointerId !== drag?.id) return;
    const { card, ghost, frame, target } = drag;
    drag = null;
    if (!ghost) return;
    suppressClick = true;
    cancelAnimationFrame(frame);
    ghost.remove();
    target?.classList.remove("drag-over");
    if (event.type === "pointerup") {
      // The pointer can move again between the last animation frame and release.
      const destination = destinationAt(event.clientX, event.clientY);
      if (destination) place(card, zones.indexOf(destination) - 1);
    }
  }
  board.addEventListener("pointerup", finish);
  board.addEventListener("lostpointercapture", finish);
  board.addEventListener("pointercancel", finish);
  board.addEventListener("click", event => {
    if (suppressClick && event.detail) event.stopPropagation();
    suppressClick = false;
  }, true);
}

function initializeQuiz(panel) {
  const fullscreenButton = panel.querySelector(".quiz-fullscreen");
  fullscreenButton.addEventListener("click", async () => {
    if (focusedQuiz) {
      leaveQuizFocus();
      return;
    }

    showQuizFocus(panel);
    if (fullscreenPending || !document.fullscreenEnabled) return;

    fullscreenPending = true;
    try {
      await document.documentElement.requestFullscreen();
      if (!focusedQuiz) await document.exitFullscreen();
    } catch {
      // Keep the quiz-only layout when the browser blocks native fullscreen.
    } finally {
      fullscreenPending = false;
    }
  });

  if (panel.hasAttribute("data-written")) {
    initializeWrittenQuiz(panel);
    return;
  }

  const form = panel.querySelector("form");
  const questions = [...form.querySelectorAll(".question")];
  const sortingBoards = [];
  for (const question of questions) {
    addQuestionCopyButton(question);
    if (panel.dataset.quiz.startsWith("systems-") && question.querySelector(".matching-prompts")) {
      sortingBoards.push(initializeSorting(question));
    }
  }
  const result = form.querySelector(".quiz-result");
  const submitButton = form.querySelector("[type=submit]");
  const resetButton = form.querySelector("[type=reset]");

  form.addEventListener("submit", event => {
    event.preventDefault();
    if (submitButton.disabled) return;
    const score = questions.reduce((sum, question) => sum + scoreQuestion(question), 0);
    for (const render of sortingBoards) render();
    result.textContent = `Score ${points.format(score)} / ${questions.length}`;
    result.hidden = false;
    submitButton.disabled = true;
    resetButton.hidden = false;
    result.focus();
  });

  form.addEventListener("reset", () => {
    for (const control of form.querySelectorAll("input, select")) control.disabled = false;
    for (const render of sortingBoards) render(true);
    for (const question of questions) question.classList.remove("incorrect-question");
    for (const choice of form.querySelectorAll(".choice")) {
      choice.classList.remove("correct-choice");
      choice.querySelector(".choice-mark")?.remove();
    }
    for (const feedback of form.querySelectorAll(".question-feedback")) feedback.hidden = true;
    result.hidden = true;
    submitButton.disabled = false;
    resetButton.hidden = true;
    const focusTarget = focusedQuiz === panel ? fullscreenButton : panel.querySelector("h2");
    focusTarget.focus();
  });
}

if (main) {
  main.addEventListener("click", event => {
    const link = event.target.closest("[data-quiz-route]");
    if (!link || link.hasAttribute("data-standalone") || location.protocol === "file:" || event.button !== 0 ||
        event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    location.hash = link.dataset.quizRoute;
  });
  window.addEventListener("hashchange", () => renderRoute(true));
  document.querySelector(".skip-link").addEventListener("click", event => {
    event.preventDefault();
    (activeQuiz?.querySelector("h2") ?? moduleTitle).focus();
  });
  retryQuiz.addEventListener("click", () => renderRoute(true));
  renderRoute(false);
} else {
  const panel = document.querySelector(".quiz-panel");
  initializeQuiz(panel);
  typesetQuiz(panel);
}
