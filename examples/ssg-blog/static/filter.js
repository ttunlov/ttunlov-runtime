const searchInput = document.querySelector("[data-blog-search]");
const countElement = document.querySelector("[data-blog-count]");
const emptyElement = document.querySelector("[data-blog-empty]");

const tagButtons = Array.from(document.querySelectorAll("[data-blog-tag]"));
const postCards = Array.from(document.querySelectorAll("[data-blog-post]"));

let selectedTag = "";

function applyFilter() {
  const query = (searchInput?.value ?? "").trim().toLowerCase();

  let visibleCount = 0;

  for (const card of postCards) {
    const tags = (card.dataset.blogTags ?? "").split(",");
    const text = (card.dataset.blogText ?? "").toLowerCase();

    const isVisible = (!selectedTag || tags.includes(selectedTag)) && text.includes(query);

    card.hidden = !isVisible;

    if (card.previousElementSibling?.tagName === "HR") {
      card.previousElementSibling.hidden = !isVisible || visibleCount === 0;
    }

    if (isVisible) {
      visibleCount += 1;
    }
  }

  if (countElement) {
    countElement.textContent = `${visibleCount} of ${postCards.length} posts`;
  }

  if (emptyElement) {
    emptyElement.hidden = visibleCount > 0;
  }

  for (const button of tagButtons) {
    button.setAttribute("aria-pressed", String(button.dataset.blogTag === selectedTag));
  }
}

searchInput?.addEventListener("input", applyFilter);

for (const button of tagButtons) {
  button.addEventListener("click", () => {
    const tag = button.dataset.blogTag ?? "";
    selectedTag = tag && selectedTag === tag ? "" : tag;

    applyFilter();
  });
}
