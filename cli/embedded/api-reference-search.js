(function () {
  const input = document.getElementById("search-input");
  const list = document.getElementById("search-results");
  if (!input || !list) return;

  const rootPrefix = input.getAttribute("data-root") || "./";
  input.addEventListener("input", function () {
    const query = input.value.trim().toLowerCase();
    list.innerHTML = "";
    if (!query) return;

    const matches = TTUNLOV_SEARCH_INDEX.filter(function (entry) {
      return entry.name.toLowerCase().includes(query) || entry.module.toLowerCase().includes(query);
    }).slice(0, 20);

    for (const entry of matches) {
      const li = document.createElement("li");
      const link = document.createElement("a");
      link.className = "search-result-link";
      link.href = rootPrefix + entry.href;

      const top = document.createElement("div");
      top.className = "search-result-top";

      const name = document.createElement("span");
      name.className = "search-result-name";
      name.textContent = entry.name;

      const kind = document.createElement("span");
      kind.className = "search-result-kind";
      kind.textContent = entry.kind;

      top.appendChild(name);
      top.appendChild(kind);

      const mod = document.createElement("span");
      mod.className = "search-result-module";
      mod.textContent = entry.module;

      link.appendChild(top);
      link.appendChild(mod);
      li.appendChild(link);
      list.appendChild(li);
    }
  });

  document.addEventListener("click", function (event) {
    if (!input.contains(event.target) && !list.contains(event.target)) {
      list.innerHTML = "";
    }
  });

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") list.innerHTML = "";
  });

  const toggle = document.getElementById("nav-fab");
  const sidebar = document.querySelector(".sidebar");
  const backdrop = document.getElementById("sidebar-backdrop");
  if (toggle && sidebar) {
    const setOpen = function (open) {
      sidebar.classList.toggle("nav-open", open);
      if (backdrop) backdrop.classList.toggle("nav-open", open);
      toggle.setAttribute("aria-expanded", String(open));
    };
    toggle.addEventListener("click", function () {
      setOpen(!sidebar.classList.contains("nav-open"));
    });
    if (backdrop) {
      backdrop.addEventListener("click", function () {
        setOpen(false);
      });
    }
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") setOpen(false);
    });
  }

  const activeSidebarLink = document.querySelector(".sidebar-nav .active");
  if (activeSidebarLink) {
    activeSidebarLink.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: "instant",
    });
  }
})();
