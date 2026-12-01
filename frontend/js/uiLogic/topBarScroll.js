
/**
 * initializes the sticky top bar scroll effect
 */
export function initTopBarScroll() {
    const topBar = document.querySelector(".top-bar");
    const topBarFixedRectangle = document.querySelector(".top-bar-fixedRectangle");

    document.addEventListener("scroll", function() {
        const scrollPosition = window.scrollY;

        if (topBarFixedRectangle) {
            if (scrollPosition > 0) {
                topBarFixedRectangle.style.top = `-${scrollPosition}px`;
            } else {
                topBarFixedRectangle.style.top = "0";
            }
        }

        if (scrollPosition > 10) {
            topBar.classList.add("scrolled");
        } else {
            topBar.classList.remove("scrolled");
        }
    });
}

/**
 * Side menu (links and data-sets): the tab on the left edge opens it, the X or Escape closes it.
 */
export function initSideMenu() {
    const tab = document.getElementById("menu-edge-tab");
    const close = document.getElementById("menu-close");
    const setOpen = (open) => {
        document.body.classList.toggle("menu-open", open);
        tab.setAttribute("aria-expanded", String(open));
    };
    tab.addEventListener("click", () => setOpen(true));
    close.addEventListener("click", () => setOpen(false));
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && document.body.classList.contains("menu-open")) setOpen(false);
    });
}

/**
 * On narrow screens the toolbar shows only the lobby name and a "more" button that opens the
 * list of actions. Choosing an action, or clicking anywhere else, closes it.
 */
export function initToolbarMore() {
    const more = document.getElementById("toolbar-more");
    const actions = document.getElementById("toolbar-actions");
    const setOpen = (open) => {
        actions.classList.toggle("open", open);
        more.setAttribute("aria-expanded", String(open));
    };
    more.addEventListener("click", (e) => {
        e.stopPropagation();
        setOpen(!actions.classList.contains("open"));
    });
    actions.addEventListener("click", (e) => {
        if (e.target.closest(".lobby-badge-btn")) setOpen(false);
    });
    document.addEventListener("click", (e) => {
        if (!actions.contains(e.target)) setOpen(false);
    });
}
