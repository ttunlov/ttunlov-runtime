(function () {
  const input = document.querySelector("#search-input");
  const list = document.querySelector("#search-results");
  if (!input || !list) return;

  const rootPrefix = input.dataset.root || "./";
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

      top.append(name);
      top.append(kind);

      const mod = document.createElement("span");
      mod.className = "search-result-module";
      mod.textContent = entry.module;

      link.append(top);
      link.append(mod);
      li.append(link);
      list.append(li);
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

  const toggle = document.querySelector("#nav-fab");
  const sidebar = document.querySelector(".sidebar");
  const backdrop = document.querySelector("#sidebar-backdrop");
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

  const sidebarNav = document.querySelector(".sidebar-nav");
  const activeSidebarLink = sidebarNav ? sidebarNav.querySelector(".active") : null;
  if (sidebarNav && activeSidebarLink) {
    const navRect = sidebarNav.getBoundingClientRect();
    const linkRect = activeSidebarLink.getBoundingClientRect();
    const targetScrollTop =
      sidebarNav.scrollTop +
      (linkRect.top - navRect.top) -
      (sidebarNav.clientHeight - linkRect.height) / 2;
    sidebarNav.scrollTop = Math.max(0, targetScrollTop);
  }
})();
