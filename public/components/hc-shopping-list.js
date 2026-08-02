import { LitElement, html, css } from '/js/vendor/lit.bundle.js';
import { eventBus } from '/js/event-bus.js';
import { db } from '/js/firebase-config.js';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  addDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp,
  query,
  orderBy,
  increment
} from 'https://www.gstatic.com/firebasejs/10.7.0/firebase-firestore.js';
import { withTimeout } from '/js/firestore-utils.js';
import { getCurrentUser } from '/js/auth.js';
import { getCurrentGroupId } from '/js/group.js';
import { searchProducts, UNITS, PRIORITIES, incrementProductPurchaseByName, findOrCreateProduct, getProduct } from '/js/db.js';
import {
  DEFAULT_SHOPPING_CATEGORIES,
  CATEGORY_COLORS,
  getCategoriesForList,
  createGroupCategory,
  getNextAvailableColor
} from '/js/categories.js';
import {
  ensureActiveShopping,
  startNewShopping,
  addProductToShopping,
  subscribeToShoppingItems,
  setShoppingItemStatus,
  removeProductFromShopping,
  updateShoppingItem,
  getShoppings,
  getShoppingItems
} from '/js/shoppings.js';
import { computeShoppingCounts, partitionShoppings } from '/js/shoppings-utils.js';
import { findMatches, findExactMatch } from '/js/product-matching.js';
import { updateList } from '/js/lists.js';
import './hc-list-item.js';
import './hc-ticket-scanner.js';
import './hc-cost-split.js';

export class HcShoppingList extends LitElement {
  static properties = {
    listId: { type: String, attribute: 'list-id' },
    userId: { type: String, attribute: 'user-id' },
    listType: { type: String, attribute: 'list-type' }, // 'shopping' or 'agnostic'
    // Vista "compra de hoy" (sublista)
    _shoppingView: { type: Boolean, state: true },
    _shoppingItems: { type: Array, state: true },
    _shoppingLoading: { type: Boolean, state: true },
    _listName: { type: String, state: true },
    _isRecurring: { type: Boolean, state: true },
    _activeShoppingId: { type: String, state: true },
    _shoppingShowBought: { type: Boolean, state: true },
    _shoppingShowPending: { type: Boolean, state: true },
    _historyView: { type: Boolean, state: true },
    _history: { type: Object, state: true },
    _historyLoading: { type: Boolean, state: true },
    _historyDetail: { type: Object, state: true },
    _historyDetailItems: { type: Array, state: true },
    readonly: { type: Boolean, attribute: 'readonly' }, // Lista cerrada = solo lectura
    items: { type: Array, state: true },
    members: { type: Array, state: true },
    groupByCategory: { type: Boolean, state: true },
    showChecked: { type: Boolean, state: true },
    showUnchecked: { type: Boolean, state: true },
    filterByAssignee: { type: String, state: true },
    viewMode: { type: String, state: true }, // 'list' or 'table'
    _collapsedCategories: { type: Object, state: true }, // Categorías colapsadas {categoryId: true}
    _categoryOrder: { type: Array, state: true }, // Orden personalizado de categorías
    _draggedCategory: { type: String, state: true }, // Categoría siendo arrastrada
    _expandedItems: { type: Object, state: true }, // Sublistas expandidas {itemId: true}
    _productImageMap: { type: Object, state: true }, // productId -> imageUrl|null
    _productCategoryMap: { type: Object, state: true }, // productId -> categoryId|null
    splitConfig: { type: Object, state: true },
    loading: { type: Boolean, state: true },
    loadError: { type: String, state: true },
    newItemName: { type: String, state: true },
    newItemQuantity: { type: Number, state: true },
    newItemUnit: { type: String, state: true },
    newItemNotes: { type: String, state: true }, // Para listas agnósticas
    newItemPriority: { type: String, state: true }, // Para listas agnósticas
    newItemIsChecklist: { type: Boolean, state: true }, // Si el item es una sublista
    newChecklistItems: { type: Array, state: true }, // Items de la sublista al crear
    newChecklistItemQuantity: { type: Number, state: true },
    newChecklistItemUnit: { type: String, state: true },
    suggestions: { type: Array, state: true },
    showSuggestions: { type: Boolean, state: true },
    selectedSuggestionIndex: { type: Number, state: true },
    mode: { type: String, state: true }, // 'shopping' or 'edit'
    // Estado para edición de items
    editingItem: { type: Object, state: true },
    editItemName: { type: String, state: true },
    editItemQuantity: { type: Number, state: true },
    editItemUnit: { type: String, state: true },
    editItemNotes: { type: String, state: true },
    editItemPriority: { type: String, state: true },
    // Estado para edición de sublistas
    editItemIsChecklist: { type: Boolean, state: true },
    editChecklistItems: { type: Array, state: true },
    editChecklistItemText: { type: String, state: true },
    editChecklistItemQuantity: { type: Number, state: true },
    editChecklistItemUnit: { type: String, state: true },
    // Estado para categorías
    _categories: { type: Array, state: true },
    newItemCategory: { type: String, state: true },
    editItemCategory: { type: String, state: true },
    _showNewCategoryForm: { type: Boolean, state: true },
    _newCategoryName: { type: String, state: true },
    _newCategoryIcon: { type: String, state: true },
    _newCategoryBgColor: { type: String, state: true },
    _newCategoryTextColor: { type: String, state: true },
    // Quick add
    _quickAddValue: { type: String, state: true },
    _duplicateWarnings: { type: Array, state: true },
    // Ordenación en tabla
    _sortColumn: { type: String, state: true },
    _sortDirection: { type: String, state: true },
    // Lightbox para imágenes
    _lightboxImageUrl: { type: String, state: true }
  };

  static styles = css`
    :host {
      display: block;
    }

    /* Espacio para navegación móvil fija */
    @media (max-width: 767px) {
      :host {
        padding-bottom: 80px;
      }
    }

    .list-controls {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin-bottom: 1rem;
    }

    .control-btn {
      padding: 0.375rem 0.75rem;
      background: transparent;
      border: 1px solid var(--color-border, #ede4dd);
      border-radius: 0.375rem;
      font-size: 0.875rem;
      cursor: pointer;
      transition: all 0.15s ease;
    }

    /* Botón de ACCIÓN (marcar/desmarcar todos): se distingue de los filtros
       con un borde de acento y algo de separación, para no confundirlo. */
    .control-btn-action {
      margin-left: auto;
      border-color: var(--color-primary, #e07b5c);
      color: var(--color-primary, #e07b5c);
      font-weight: 600;
    }

    .control-btn-action:hover {
      background: var(--color-primary-bg, #fbeae4);
    }

    .control-btn:hover {
      background: var(--color-bg-secondary, #fff5ee);
    }

    .control-btn.active {
      background: var(--color-primary-bg, rgba(224, 123, 92, 0.1));
      border-color: var(--color-primary, #e07b5c);
      color: var(--color-primary, #e07b5c);
    }

    .control-btn-small {
      padding: 0.25rem 0.5rem;
      min-width: 2rem;
    }

    .mode-toggle {
      display: flex;
      background: var(--color-bg-tertiary, #ffede3);
      border-radius: 0.5rem;
      padding: 0.25rem;
      margin-bottom: 1rem;
    }

    /* Vista "compra de hoy" */
    .shopping-header {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      margin-bottom: 1rem;
    }

    .shopping-title {
      font-weight: 700;
      color: var(--color-text, #2b2b2b);
    }

    .shopping-items {
      display: flex;
      flex-direction: column;
      gap: 0.4rem;
      margin-top: 0.75rem;
    }

    .shopping-item {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.6rem 0.75rem;
      border: 1px solid var(--color-border, #eadfd9);
      border-radius: 0.5rem;
      background: var(--color-bg, #fffbf8);
    }

    .shopping-item.status-bought {
      background: var(--color-success-bg, rgba(107, 190, 134, 0.12));
      border-color: var(--color-success, #6bbe86);
    }

    .shopping-item.status-bought .shopping-item-name {
      text-decoration: line-through;
      opacity: 0.7;
    }

    .shopping-item.status-not_found {
      background: var(--color-danger-bg, rgba(217, 107, 107, 0.12));
      border-color: var(--color-danger, #d96b6b);
    }

    .shopping-item.status-not_found .shopping-item-name {
      text-decoration: line-through dotted;
      opacity: 0.7;
    }

    .shopping-item-name { flex: 1; }
    .shopping-item-qty { color: var(--color-text-secondary, #7a6e6a); font-size: 0.85rem; }

    .shopping-summary {
      margin: 0.25rem 0 0.75rem;
      color: var(--color-text-secondary, #7a6e6a);
      font-size: 0.85rem;
    }

    .shopping-item-qty-edit {
      display: flex;
      gap: 0.25rem;
      align-items: center;
    }

    .shopping-item-qty-edit .qty-input {
      width: 3.2rem;
      padding: 0.3rem 0.35rem;
      border: 1px solid var(--color-border, #eadfd9);
      border-radius: 6px;
      font-size: 0.85rem;
      text-align: right;
    }

    .shopping-item-qty-edit .unit-input {
      width: 4.5rem;
      padding: 0.3rem 0.35rem;
      border: 1px solid var(--color-border, #eadfd9);
      border-radius: 6px;
      font-size: 0.85rem;
    }

    .shopping-item-actions { display: flex; gap: 0.25rem; }

    .s-btn {
      min-width: 36px;
      min-height: 36px;
      border: 1px solid var(--color-border, #eadfd9);
      border-radius: 8px;
      background: var(--color-bg, #fffbf8);
      color: var(--color-text, #3a302c);
      cursor: pointer;
      font-size: 0.95rem;
    }

    .s-btn-bought.active {
      background: var(--color-success, #6bbe86);
      border-color: var(--color-success, #6bbe86);
      color: #fff;
    }

    .s-btn-notfound.active {
      background: var(--color-warning, #e8ac4e);
      border-color: var(--color-warning, #e8ac4e);
      color: #fff;
    }

    .s-btn.danger:hover {
      background: var(--color-danger-bg, rgba(217, 107, 107, 0.12));
      border-color: var(--color-danger, #d96b6b);
    }

    .mode-btn {
      flex: 1;
      padding: 0.5rem 1rem;
      border: none;
      background: transparent;
      border-radius: 0.375rem;
      font-size: 0.875rem;
      font-weight: 500;
      cursor: pointer;
      transition: all 0.15s ease;
      color: var(--color-text-secondary, #7a6e6a);
    }

    .mode-btn:hover {
      color: #334155;
    }

    .mode-btn.active {
      background: var(--color-bg, #fffbf8);
      color: var(--color-primary, #e07b5c);
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.1);
    }

    .sublist-toggle {
      margin-right: 0.5rem;
      background: transparent;
      border: none;
      cursor: pointer;
      font-size: 0.875rem;
      color: var(--color-text-secondary, #7a6e6a);
    }

    .sublist-toggle[aria-expanded="true"] {
      color: var(--color-text, #3a302c);
    }

    .sublist-row td {
      padding: 0.5rem 1rem;
      background: var(--color-bg-secondary, #fff5ee);
    }

    .sublist-items {
      display: flex;
      flex-direction: column;
      gap: 0.375rem;
      padding: 0.25rem 0;
    }

    .sublist-item {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      font-size: 0.875rem;
      color: var(--color-text, #3a302c);
    }

    .sublist-check {
      width: 18px;
      height: 18px;
      border: 1.5px solid var(--color-border-dark, #ddd1c9);
      border-radius: 3px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 0.625rem;
      background: var(--color-bg, #fffbf8);
      color: var(--color-text, #3a302c);
    }

    .sublist-check.checked {
      background: var(--color-success, #6bbe86);
      border-color: var(--color-success, #6bbe86);
      color: white;
    }

    .sublist-item-qty {
      color: var(--color-text-secondary, #7a6e6a);
      font-size: 0.8125rem;
      white-space: nowrap;
    }

    .product-image-inline {
      width: 28px;
      height: 28px;
      border-radius: 6px;
      object-fit: cover;
      margin-right: 0.5rem;
      border: 1px solid var(--color-border, #ede4dd);
      cursor: zoom-in;
      transition: transform 0.15s ease;
    }

    .product-image-inline:hover {
      transform: scale(1.15);
    }

    .image-lightbox {
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.9);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 100000;
      cursor: zoom-out;
      animation: lightbox-fade-in 0.2s ease;
    }

    .image-lightbox img {
      max-width: 90vw;
      max-height: 90vh;
      border-radius: 8px;
      box-shadow: 0 4px 20px rgba(0, 0, 0, 0.5);
    }

    @keyframes lightbox-fade-in {
      from { opacity: 0; }
      to { opacity: 1; }
    }

    .filter-select {
      padding: 0.375rem 0.75rem;
      background: var(--color-bg, #fffbf8);
      border: 1px solid var(--color-border, #ede4dd);
      border-radius: 0.375rem;
      font-size: 0.875rem;
      cursor: pointer;
      transition: all 0.15s ease;
      color: var(--color-text, #3a302c);
    }

    @media (prefers-color-scheme: dark) {
      .control-btn {
        border-color: #475569;
        color: #94a3b8;
      }

      .control-btn:hover {
        background: #334155;
        color: #f1f5f9;
      }

      .control-btn.active {
        background: #1e3a5f;
        border-color: var(--color-primary, #e07b5c);
        color: var(--color-primary, #e07b5c);
      }

      .mode-toggle {
        background: #334155;
      }

      .mode-btn {
        color: #94a3b8;
      }

      .mode-btn:hover {
        color: #f1f5f9;
      }

      .mode-btn.active {
        background: #1e293b;
        color: var(--color-primary, #e07b5c);
      }

      .filter-select {
        background: #1e293b;
        border-color: #334155;
        color: #f1f5f9;
      }
    }

    .filter-select:focus {
      outline: none;
      border-color: var(--color-primary, #e07b5c);
    }

    .add-item-section {
      margin-bottom: 1.5rem;
    }

    .add-item-form {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      align-items: flex-end;
    }

    .input-group {
      position: relative;
      flex: 1;
      min-width: 200px;
    }

    .input-group label {
      display: block;
      font-size: 0.75rem;
      color: var(--color-text-secondary, #7a6e6a);
      margin-bottom: 0.25rem;
    }

    .add-item-input {
      width: 100%;
      padding: 0.75rem 1rem;
      border: 1px solid var(--color-border, #ede4dd);
      border-radius: 0.5rem;
      font-size: 1rem;
      transition: border-color 0.15s ease;
      box-sizing: border-box;
      background: var(--color-bg, #fffbf8);
      color: var(--color-text, #3a302c);
    }

    .add-item-input::placeholder {
      color: var(--color-text-tertiary, #a89e9a);
    }

    .add-item-input:focus {
      outline: none;
      border-color: var(--color-primary, #e07b5c);
      box-shadow: 0 0 0 3px var(--color-primary-bg, rgba(224, 123, 92, 0.1));
    }

    @media (prefers-color-scheme: dark) {
      .add-item-input {
        background: #1e293b;
        color: #f1f5f9;
        border-color: #334155;
      }

      .add-item-input::placeholder {
        color: #64748b;
      }

      .add-item-input:focus {
        border-color: var(--color-primary, #e07b5c);
      }
    }

    .suggestions-dropdown {
      position: absolute;
      top: 100%;
      left: 0;
      right: 0;
      background: var(--color-bg, #fffbf8);
      border: 1px solid var(--color-border, #ede4dd);
      border-radius: 0.5rem;
      box-shadow: 0 4px 6px -1px rgba(0,0,0,0.1);
      z-index: 100;
      max-height: 200px;
      overflow-y: auto;
      margin-top: 2px;
    }

    .suggestion-item {
      padding: 0.75rem 1rem;
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: 0.5rem;
      transition: background 0.1s ease;
      color: var(--color-text, #3a302c);
    }

    .suggestion-item:hover,
    .suggestion-item.selected {
      background: var(--color-bg-tertiary, #ffede3);
    }

    .suggestion-icon {
      font-size: 1.25rem;
    }

    .suggestion-name {
      flex: 1;
    }

    .suggestion-category {
      font-size: 0.75rem;
      color: var(--color-text-tertiary, #a89e9a);
    }

    @media (prefers-color-scheme: dark) {
      .suggestions-dropdown {
        background: #1e293b;
        border-color: #334155;
      }

      .suggestion-item {
        color: #f1f5f9;
      }

      .suggestion-item:hover,
      .suggestion-item.selected {
        background: #334155;
      }

      .suggestion-category {
        color: #64748b;
      }
    }

    .quantity-input {
      width: 70px;
    }

    .quantity-input input {
      width: 100%;
      padding: 0.75rem;
      border: 1px solid var(--color-border, #ede4dd);
      border-radius: 0.5rem;
      font-size: 1rem;
      text-align: center;
      background: var(--color-bg, #fffbf8);
      color: var(--color-text, #3a302c);
    }

    .quantity-input input:focus {
      outline: none;
      border-color: var(--color-primary, #e07b5c);
    }

    .unit-select {
      width: 130px;
    }

    .unit-select select {
      width: 100%;
      padding: 0.75rem;
      border: 1px solid var(--color-border, #ede4dd);
      border-radius: 0.5rem;
      font-size: 1rem;
      background: var(--color-bg, #fffbf8);
      color: var(--color-text, #3a302c);
      cursor: pointer;
    }

    .unit-select select:focus {
      outline: none;
      border-color: var(--color-primary, #e07b5c);
    }

    @media (prefers-color-scheme: dark) {
      .quantity-input input {
        background: #1e293b;
        color: #f1f5f9;
        border-color: #334155;
      }

      .unit-select select {
        background: #1e293b;
        color: #f1f5f9;
        border-color: #334155;
      }
    }

    .add-btn {
      padding: 0.75rem 1.5rem;
      background: var(--color-primary, #e07b5c);
      color: white;
      border: none;
      border-radius: 0.5rem;
      font-weight: 500;
      cursor: pointer;
      transition: background 0.15s ease;
      height: fit-content;
    }

    .add-btn:hover {
      background: var(--color-primary-dark, #c9624a);
    }

    .add-btn:disabled {
      background: var(--color-text-tertiary, #a89e9a);
      cursor: not-allowed;
    }

    /* Formulario móvil - elementos visibles */
    @media (max-width: 640px) {
      .add-item-form {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 0.5rem;
      }

      .input-group {
        grid-column: 1 / -1;
        min-width: 0;
      }

      .category-select {
        grid-column: 1 / -1;
        min-width: 0;
      }

      .quantity-input {
        width: auto;
      }

      .unit-select {
        width: auto;
      }

      .add-btn {
        grid-column: 1 / -1;
      }

      .priority-select {
        grid-column: 1 / -1;
      }

      .checklist-option {
        grid-column: 1 / -1;
      }

      .notes-input {
        grid-column: 1 / -1;
      }
    }

    .category-group {
      margin-bottom: 1.5rem;
    }

    /* Drag & Drop para categorías */
    .category-group[draggable="true"] .category-header {
      cursor: grab;
    }

    .category-group.dragging {
      opacity: 0.5;
    }

    .category-group.drag-over {
      border-top: 2px solid var(--color-primary, #e07b5c);
      margin-top: -2px;
    }

    .category-group.drag-over-bottom {
      border-bottom: 2px solid var(--color-primary, #e07b5c);
      margin-bottom: -2px;
    }

    .drag-handle {
      cursor: grab;
      opacity: 0.5;
      font-size: 0.75rem;
      margin-right: 0.25rem;
    }

    .drag-handle:active {
      cursor: grabbing;
    }

    .category-header:hover .drag-handle {
      opacity: 1;
    }

    @media (prefers-color-scheme: dark) {
      .category-group.drag-over {
        border-top-color: #60a5fa;
      }

      .category-group.drag-over-bottom {
        border-bottom-color: #60a5fa;
      }
    }

    /* Ocultar el triángulo nativo de details/summary */
    details.category-group > summary {
      list-style: none;
    }
    details.category-group > summary::-webkit-details-marker {
      display: none;
    }

    .category-header {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.5rem 0.75rem;
      font-weight: 500;
      border-radius: 0.5rem;
      margin-bottom: 0.5rem;
      color: var(--color-text-secondary, #7a6e6a);
      font-size: 0.875rem;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      cursor: pointer;
      user-select: none;
      transition: opacity 0.2s;
    }

    summary.category-header:hover {
      opacity: 0.85;
    }

    .category-name {
      flex: 1;
    }

    .category-chevron {
      width: 1rem;
      height: 1rem;
      transition: transform 0.2s ease;
    }

    .category-chevron::before {
      content: '▼';
      font-size: 0.6rem;
      display: block;
    }

    details.category-group:not([open]) .category-chevron::before {
      content: '▶';
    }

    details.category-group:not([open]) .items-list {
      display: none;
    }

    .category-count {
      background: rgba(255, 255, 255, 0.3);
      padding: 0.125rem 0.5rem;
      border-radius: 9999px;
      font-size: 0.75rem;
      color: inherit;
    }

    .items-list {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 0.75rem;
    }

    @media (max-width: 900px) {
      .items-list {
        grid-template-columns: repeat(2, 1fr);
      }
    }

    @media (max-width: 600px) {
      .items-list {
        grid-template-columns: 1fr;
      }
    }

    /* View toggle buttons */
    .view-toggle {
      display: flex;
      background: var(--color-bg-tertiary, #ffede3);
      border-radius: 0.375rem;
      padding: 0.125rem;
    }

    .view-toggle-btn {
      padding: 0.375rem 0.5rem;
      border: none;
      background: transparent;
      border-radius: 0.25rem;
      cursor: pointer;
      font-size: 1rem;
      color: var(--color-text-secondary, #7a6e6a);
      transition: all 0.15s ease;
      line-height: 1;
    }

    .view-toggle-btn:hover {
      color: #334155;
    }

    .view-toggle-btn.active {
      background: var(--color-bg, #fffbf8);
      color: var(--color-primary, #e07b5c);
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.1);
    }

    @media (prefers-color-scheme: dark) {
      .view-toggle {
        background: #334155;
      }

      .view-toggle-btn {
        color: #94a3b8;
      }

      .view-toggle-btn:hover {
        color: #f1f5f9;
      }

      .view-toggle-btn.active {
        background: #1e293b;
        color: var(--color-primary, #e07b5c);
      }
    }

    /* Table view styles */
    .items-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.875rem;
    }

    .items-table th,
    .items-table td {
      padding: 0.625rem 0.75rem;
      text-align: left;
      border-bottom: 1px solid var(--color-border, #ede4dd);
    }

    .items-table th {
      font-weight: 500;
      font-size: 0.75rem;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--color-text-secondary, #7a6e6a);
      background: var(--color-bg-secondary, #fff5ee);
    }

    .items-table tbody tr {
      transition: background 0.15s ease;
      cursor: pointer;
    }

    .items-table tbody tr:hover {
      background: var(--color-bg-secondary, #fff5ee);
    }

    .items-table tbody tr.checked {
      background: transparent;
    }

    .items-table tbody tr.checked td {
      text-decoration: line-through;
    }

    /* Producto "no encontrado" en la tabla: atenuado, no cuenta como comprado */
    .items-table tbody tr.not-found td {
      opacity: 0.55;
      text-decoration: line-through dotted;
    }

    .table-notfound-btn {
      margin-left: 0.5rem;
      background: transparent;
      border: none;
      cursor: pointer;
      font-size: 1rem;
      padding: 0.25rem;
      border-radius: 6px;
      vertical-align: middle;
    }

    .table-notfound-btn.active {
      background: var(--color-warning-bg, #fde7d0);
    }

    .table-cart-btn {
      margin-left: 0.25rem;
      min-width: 28px;
      height: 28px;
      background: transparent;
      border: 1.5px solid var(--color-border, #d0d0d0);
      color: var(--color-text, #333);
      cursor: pointer;
      font-size: 1.1rem;
      line-height: 1;
      font-weight: 700;
      border-radius: 6px;
      vertical-align: middle;
    }

    .table-cart-btn.active {
      background: var(--color-primary, #e07b5c);
      border-color: var(--color-primary, #e07b5c);
      color: #fff;
    }

    /* Producto del catálogo que ya está en la compra activa: destacado claro */
    .items-table tr.in-shopping td {
      background: linear-gradient(to right, color-mix(in srgb, var(--color-primary, #e07b5c) 38%, transparent), color-mix(in srgb, var(--color-primary, #e07b5c) 6%, transparent) 85%);
    }

    .items-table tr.in-shopping td:first-child {
      box-shadow: inset 4px 0 0 var(--color-primary, #e07b5c);
      font-weight: 600;
    }

    /* Filtros dentro de la vista de compra (comprados / pendientes) */
    .shopping-filters {
      display: flex;
      gap: 0.5rem;
      margin: 0 0 0.75rem;
    }

    .shopping-actions {
      display: flex;
      gap: 0.5rem;
      flex-wrap: wrap;
      margin-bottom: 0.5rem;
    }

    /* Historial de compras */
    .history-section {
      margin: 0.75rem 0 0.35rem;
      font-size: 0.8rem;
      font-weight: 600;
      color: var(--color-text-secondary, #7a6e6a);
      text-transform: uppercase;
      letter-spacing: 0.03em;
    }

    .history-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
      width: 100%;
      padding: 0.7rem 0.75rem;
      margin-bottom: 0.4rem;
      border: 1px solid var(--color-border, #eadfd9);
      border-radius: 0.5rem;
      background: var(--color-bg, #fffbf8);
      color: var(--color-text, #3a302c);
      cursor: pointer;
      font-size: 0.95rem;
      text-align: left;
    }

    .history-row.is-active {
      border-color: var(--color-primary, #e07b5c);
      background: var(--color-primary-bg, rgba(224, 123, 92, 0.1));
    }

    .history-row-name { flex: 1; }

    .history-row-badge {
      font-size: 0.75rem;
      font-weight: 600;
      color: #fff;
      background: var(--color-primary, #e07b5c);
      padding: 0.1rem 0.5rem;
      border-radius: 999px;
    }

    .history-status {
      min-width: 1.4rem;
      text-align: center;
    }

    /* Toggle de activar/desactivar modo recurrente (catálogo + compras) */
    .recurring-toggle {
      display: block;
      width: 100%;
      margin: 0 0 1rem;
      padding: 0.5rem 0.75rem;
      background: var(--color-bg-secondary, #fff5ee);
      border: 1.5px dashed var(--color-border, #ede4dd);
      color: var(--color-text, #3a302c);
      border-radius: 0.5rem;
      cursor: pointer;
      font-size: 0.875rem;
      font-weight: 600;
    }

    .recurring-toggle.active {
      background: var(--color-primary, #e07b5c);
      border-style: solid;
      border-color: var(--color-primary, #e07b5c);
      color: #fff;
    }

    .items-table .checkbox-cell {
      width: 40px;
      text-align: center;
    }

    .table-checkbox {
      width: 20px;
      height: 20px;
      border: 2px solid var(--color-border-dark, #ddd1c9);
      border-radius: 50%;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: all 0.15s ease;
      font-size: 0.75rem;
      background: var(--color-bg, #fffbf8);
    }

    .table-checkbox:hover {
      border-color: var(--color-success, #6bbe86);
    }

    .table-checkbox.checked {
      background: var(--color-success, #6bbe86);
      border-color: var(--color-success, #6bbe86);
      color: white;
    }

    .table-quantity {
      white-space: nowrap;
    }

    .table-assign {
      width: 100px;
    }

    .assign-select {
      width: 100%;
      padding: 0.25rem 0.375rem;
      font-size: 0.75rem;
      border: 1px solid var(--color-border, #ede4dd);
      border-radius: 0.375rem;
      background: var(--color-bg, #fffbf8);
      color: var(--color-text, #3a302c);
      cursor: pointer;
    }

    .assign-select:focus {
      outline: none;
      border-color: var(--color-primary, #e07b5c);
    }

    .table-actions {
      width: 80px;
      text-align: right;
    }

    .table-actions button {
      width: 28px;
      height: 28px;
      border: none;
      background: transparent;
      border-radius: 0.25rem;
      cursor: pointer;
      font-size: 0.875rem;
      opacity: 0;
      transition: all 0.15s ease;
    }

    .items-table tbody tr:hover .table-actions button {
      opacity: 1;
    }

    .table-actions button:hover {
      background: var(--color-bg-tertiary, #ffede3);
    }

    .table-actions button.danger:hover {
      background: #fef2f2;
    }

    /* Cabeceras ordenables */
    .items-table th.sortable {
      cursor: pointer;
      user-select: none;
    }

    .items-table th.sortable:hover {
      background: var(--color-border, #ede4dd);
    }

    .items-table th.sorted {
      color: var(--color-primary, #e07b5c);
    }

    /* Filas de categoría en tabla */
    .items-table .category-row td {
      font-weight: 600;
      font-size: 0.875rem;
      padding: 0.5rem 0.75rem;
    }

    .items-table .category-row .category-count {
      font-weight: 400;
      opacity: 0.7;
      margin-left: 0.5rem;
    }

    .items-table .category-row {
      cursor: pointer;
      user-select: none;
    }

    .items-table .category-row:hover td {
      opacity: 0.85;
    }

    .items-table .category-row.dragging {
      opacity: 0.5;
    }

    .items-table .category-row.drag-over td {
      border-top: 2px solid var(--color-primary, #e07b5c);
    }

    .items-table .category-row.drag-over-bottom td {
      border-bottom: 2px solid var(--color-primary, #e07b5c);
    }

    .category-chevron-table {
      font-size: 0.65rem;
      margin-right: 0.5rem;
      opacity: 0.7;
    }

    @media (prefers-color-scheme: dark) {
      .items-table th,
      .items-table td {
        border-color: #334155;
      }

      .items-table th {
        background: #1e293b;
        color: #94a3b8;
      }

      .items-table tbody tr:hover {
        background: #334155;
      }

      .table-checkbox {
        background: #1e293b;
        border-color: #475569;
      }

      .table-actions button:hover {
        background: #334155;
      }

      .table-actions button.danger:hover {
        background: #450a0a;
      }

      .items-table th.sortable:hover {
        background: #334155;
      }

      .items-table th.sorted {
        color: var(--color-primary, #e07b5c);
      }

      .items-table .category-row td {
        background: #1e293b;
      }

      .items-table .category-row.drag-over td {
        border-top-color: #60a5fa;
      }

      .items-table .category-row.drag-over-bottom td {
        border-bottom-color: #60a5fa;
      }
    }

    @media (max-width: 640px) {
      .items-table th,
      .items-table td {
        padding: 0.5rem;
      }

      .items-table .table-quantity {
        min-width: 72px;
      }
    }

    /* Quick add styles */
    .quick-add-section {
      margin-bottom: 1rem;
    }

    .quick-add-form {
      display: flex;
      gap: 0.5rem;
    }

    .quick-add-input {
      flex: 1;
      padding: 0.625rem 1rem;
      border: 1px solid var(--color-border, #ede4dd);
      border-radius: 0.5rem;
      font-size: 0.875rem;
      background: var(--color-bg, #fffbf8);
      color: var(--color-text, #3a302c);
      transition: border-color 0.15s ease;
    }

    .quick-add-input::placeholder {
      color: var(--color-text-tertiary, #a89e9a);
    }

    .quick-add-input:focus {
      outline: none;
      border-color: var(--color-primary, #e07b5c);
    }

    .quick-add-btn {
      width: 40px;
      height: 40px;
      border: none;
      background: var(--color-primary, #e07b5c);
      color: white;
      border-radius: 0.5rem;
      font-size: 1.25rem;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.15s ease;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .quick-add-btn:hover {
      background: var(--color-primary-dark, #c9624a);
    }

    .quick-add-btn:disabled {
      background: var(--color-text-tertiary, #a89e9a);
      cursor: not-allowed;
    }

    @media (prefers-color-scheme: dark) {
      .quick-add-input {
        background: #1e293b;
        color: #f1f5f9;
        border-color: #334155;
      }

      .quick-add-input::placeholder {
        color: #64748b;
      }

      .quick-add-input:focus {
        border-color: var(--color-primary, #e07b5c);
      }
    }

    /* Duplicate warning styles */
    .duplicate-warning {
      background: #fef3c7;
      border: 1px solid var(--color-warning, #e8ac4e);
      border-radius: 0.375rem;
      padding: 0.5rem 0.75rem;
      margin-top: 0.5rem;
      font-size: 0.75rem;
      color: #92400e;
    }

    .duplicate-warning-title {
      font-weight: 600;
      margin-bottom: 0.25rem;
      display: flex;
      align-items: center;
      gap: 0.25rem;
    }

    .duplicate-warning-items {
      display: flex;
      flex-wrap: wrap;
      gap: 0.25rem;
    }

    .duplicate-warning-item {
      background: rgba(245, 158, 11, 0.2);
      padding: 0.125rem 0.5rem;
      border-radius: 9999px;
      font-size: 0.6875rem;
    }

    /* Coincidencias del añadir rápido: clicables para marcar/desmarcar */
    .quick-match {
      margin-top: 0.5rem;
      display: flex;
      flex-direction: column;
      gap: 0.35rem;
    }

    .quick-match-title {
      font-size: 0.75rem;
      color: var(--color-text-secondary, #7a6e6a);
    }

    .quick-match-items {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
    }

    .quick-match-item {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      width: 100%;
      min-height: 44px;
      padding: 0.5rem 0.75rem;
      border: 1px solid var(--color-border, #eadfd9);
      border-radius: 0.5rem;
      background: var(--color-bg, #fff);
      color: var(--color-text, #2b2b2b);
      font-size: 0.95rem;
      text-align: left;
      cursor: pointer;
      transition: background 0.15s;
    }

    .quick-match-item:hover {
      background: var(--color-bg-secondary, #f5efec);
    }

    .quick-match-box {
      font-size: 1.2rem;
      line-height: 1;
    }

    .quick-match-item.is-checked .quick-match-name {
      text-decoration: line-through;
      opacity: 0.6;
    }

    @media (prefers-color-scheme: dark) {
      .duplicate-warning {
        background: #451a03;
        border-color: #b45309;
        color: #fcd34d;
      }

      .duplicate-warning-item {
        background: rgba(251, 191, 36, 0.2);
      }
    }

    .progress-bar {
      height: 4px;
      background: var(--color-border, #ede4dd);
      border-radius: 9999px;
      overflow: hidden;
      margin-bottom: 1rem;
    }

    .progress-fill {
      height: 100%;
      background: var(--color-success, #6bbe86);
      transition: width 0.3s ease;
    }

    .progress-text {
      font-size: 0.875rem;
      color: var(--color-text-secondary, #7a6e6a);
      margin-bottom: 0.5rem;
    }

    .empty-state {
      text-align: center;
      padding: 3rem;
      color: var(--color-text-secondary, #7a6e6a);
    }

    .empty-state-icon {
      font-size: 3rem;
      margin-bottom: 1rem;
    }

    .loading {
      text-align: center;
      padding: 2rem;
      color: var(--color-text-secondary, #7a6e6a);
    }

    .error {
      text-align: center;
      padding: 2rem;
      color: var(--color-danger, #d96b6b);
    }

    .load-error {
      text-align: center;
      padding: 2rem;
      color: var(--color-danger, #d96b6b);
      background: #fef2f2;
      border-radius: 0.5rem;
      border: 1px solid #fecaca;
    }

    .load-error p {
      margin-bottom: 1rem;
    }

    .retry-btn {
      padding: 0.5rem 1rem;
      background: var(--color-primary, #e07b5c);
      color: white;
      border: none;
      border-radius: 0.375rem;
      cursor: pointer;
      font-weight: 500;
    }

    .retry-btn:hover {
      background: var(--color-primary-dark, #c9624a);
    }

    @media (prefers-color-scheme: dark) {
      .load-error {
        background: #450a0a;
        border-color: #7f1d1d;
        color: #fca5a5;
      }
    }

    /* Estilos para formulario agnóstico */
    .notes-input {
      flex: 1;
      min-width: 150px;
    }

    .notes-input textarea {
      width: 100%;
      padding: 0.5rem;
      border: 1px solid var(--color-border, #ede4dd);
      border-radius: 0.5rem;
      font-size: 0.875rem;
      resize: none;
      font-family: inherit;
      box-sizing: border-box;
      background: var(--color-bg, #fffbf8);
      color: var(--color-text, #3a302c);
    }

    .notes-input textarea::placeholder {
      color: var(--color-text-tertiary, #a89e9a);
    }

    .notes-input textarea:focus {
      outline: none;
      border-color: var(--color-primary, #e07b5c);
    }

    .priority-select {
      width: 120px;
    }

    .priority-select select {
      width: 100%;
      padding: 0.75rem;
      border: 1px solid var(--color-border, #ede4dd);
      border-radius: 0.5rem;
      font-size: 1rem;
      background: var(--color-bg, #fffbf8);
      color: var(--color-text, #3a302c);
      cursor: pointer;
    }

    .priority-select select:focus {
      outline: none;
      border-color: var(--color-primary, #e07b5c);
    }

    /* Selector de categoría */
    .category-select {
      min-width: 150px;
    }

    .category-select select {
      width: 100%;
      padding: 0.75rem;
      border: 1px solid var(--color-border, #ede4dd);
      border-radius: 0.5rem;
      font-size: 1rem;
      background: var(--color-bg, #fffbf8);
      color: var(--color-text, #3a302c);
      cursor: pointer;
    }

    .category-select select:focus {
      outline: none;
      border-color: var(--color-primary, #e07b5c);
    }

    /* Formulario de nueva categoría inline */
    .new-category-form {
      background: var(--color-bg-secondary, #fff5ee);
      border: 1px solid var(--color-border, #ede4dd);
      border-radius: 0.5rem;
      padding: 0.75rem;
      margin-top: 0.5rem;
      width: 100%;
    }

    .new-category-form-title {
      font-size: 0.75rem;
      color: var(--color-text-secondary, #7a6e6a);
      margin-bottom: 0.5rem;
      font-weight: 500;
    }

    .new-category-form-row {
      display: flex;
      gap: 0.5rem;
      margin-bottom: 0.5rem;
    }

    .new-category-form-row input {
      flex: 1;
      padding: 0.375rem 0.5rem;
      border: 1px solid var(--color-border, #ede4dd);
      border-radius: 0.25rem;
      font-size: 0.875rem;
      background: var(--color-bg, #fffbf8);
      color: var(--color-text, #3a302c);
    }

    .new-category-form-row input:focus {
      outline: none;
      border-color: var(--color-primary, #e07b5c);
    }

    .color-picker {
      display: flex;
      gap: 0.25rem;
      flex-wrap: wrap;
    }

    .color-option {
      width: 24px;
      height: 24px;
      border: 2px solid transparent;
      border-radius: 0.25rem;
      cursor: pointer;
      transition: transform 0.15s ease;
    }

    .color-option:hover {
      transform: scale(1.1);
    }

    .color-option.selected {
      border-color: var(--color-text, #3a302c);
      box-shadow: 0 0 0 2px white inset;
    }

    .new-category-form-actions {
      display: flex;
      gap: 0.5rem;
      justify-content: flex-end;
      margin-top: 0.5rem;
    }

    .new-category-form-actions button {
      padding: 0.375rem 0.75rem;
      border-radius: 0.25rem;
      font-size: 0.75rem;
      cursor: pointer;
    }

    .btn-create-category {
      background: var(--color-primary, #e07b5c);
      border: none;
      color: white;
    }

    .btn-create-category:hover {
      background: var(--color-primary-dark, #c9624a);
    }

    .btn-cancel-category {
      background: var(--color-border, #ede4dd);
      border: none;
      color: #334155;
    }

    .btn-cancel-category:hover {
      background: var(--color-border-dark, #ddd1c9);
    }

    @media (prefers-color-scheme: dark) {
      .notes-input textarea {
        background: #1e293b;
        color: #f1f5f9;
        border-color: #334155;
      }

      .notes-input textarea::placeholder {
        color: #64748b;
      }

      .priority-select select {
        background: #1e293b;
        color: #f1f5f9;
        border-color: #334155;
      }

      .category-select select {
        background: #1e293b;
        color: #f1f5f9;
        border-color: #334155;
      }

      .new-category-form {
        background: #334155;
        border-color: #475569;
      }

      .new-category-form-title {
        color: #94a3b8;
      }

      .new-category-form-row input {
        background: #1e293b;
        color: #f1f5f9;
        border-color: #475569;
      }

      .color-option.selected {
        border-color: #f1f5f9;
      }

      .btn-cancel-category {
        background: #475569;
        color: #f1f5f9;
      }

      .btn-cancel-category:hover {
        background: #64748b;
      }
    }

    /* Checkbox "Es sublista" */
    .checklist-option {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.5rem 0;
    }

    .checklist-option input[type="checkbox"] {
      width: 18px;
      height: 18px;
      cursor: pointer;
    }

    .checklist-option label {
      font-size: 0.875rem;
      color: var(--color-text-secondary, #7a6e6a);
      cursor: pointer;
    }

    /* Formulario de subelementos */
    .checklist-builder {
      background: var(--color-bg-secondary, #fff5ee);
      border: 1px solid var(--color-border, #ede4dd);
      border-radius: 0.5rem;
      padding: 0.75rem;
      margin-top: 0.5rem;
      width: 100%;
    }

    .checklist-builder-title {
      font-size: 0.75rem;
      color: var(--color-text-secondary, #7a6e6a);
      margin-bottom: 0.5rem;
      font-weight: 500;
    }

    .checklist-builder-items {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
      margin-bottom: 0.5rem;
    }

    .checklist-builder-item {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.25rem 0.5rem;
      background: var(--color-bg, #fffbf8);
      border-radius: 0.25rem;
      font-size: 0.875rem;
      color: var(--color-text, #3a302c);
    }

    .checklist-builder-item span {
      flex: 1;
    }

    .checklist-builder-item button {
      width: 20px;
      height: 20px;
      border: none;
      background: transparent;
      cursor: pointer;
      color: var(--color-text-tertiary, #a89e9a);
      border-radius: 3px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 0.75rem;
    }

    .checklist-builder-item button:hover {
      background: #fef2f2;
      color: var(--color-danger, #d96b6b);
    }

    .checklist-builder-add {
      display: flex;
      gap: 0.5rem;
    }

    .checklist-builder-add input,
    .checklist-builder-add select {
      padding: 0.375rem 0.5rem;
      border: 1px solid var(--color-border, #ede4dd);
      border-radius: 0.25rem;
      font-size: 0.875rem;
      background: var(--color-bg, #fffbf8);
      color: var(--color-text, #3a302c);
    }

    .checklist-builder-add .checklist-builder-text {
      flex: 1;
    }

    .checklist-builder-add .checklist-builder-qty {
      width: 70px;
      flex: 0 0 auto;
    }

    .checklist-builder-add .checklist-builder-unit {
      width: 120px;
      flex: 0 0 auto;
    }

    .checklist-builder-add input::placeholder {
      color: var(--color-text-tertiary, #a89e9a);
    }

    .checklist-builder-add input:focus {
      outline: none;
      border-color: var(--color-primary, #e07b5c);
    }

    .checklist-builder-add button {
      padding: 0.375rem 0.75rem;
      background: var(--color-border, #ede4dd);
      border: none;
      border-radius: 0.25rem;
      font-size: 0.75rem;
      cursor: pointer;
      color: #334155;
    }

    .checklist-builder-add button:hover {
      background: var(--color-border-dark, #ddd1c9);
    }

    @media (prefers-color-scheme: dark) {
      .checklist-option label {
        color: #94a3b8;
      }

      .checklist-builder {
        background: #334155;
        border-color: #475569;
      }

      .checklist-builder-title {
        color: #94a3b8;
      }

      .checklist-builder-item {
        background: #1e293b;
        color: #f1f5f9;
      }

      .checklist-builder-item button {
        color: #64748b;
      }

      .checklist-builder-add input {
        background: #1e293b;
        color: #f1f5f9;
        border-color: #475569;
      }

      .checklist-builder-add input::placeholder {
        color: #64748b;
      }

      .checklist-builder-add button {
        background: #475569;
        color: #f1f5f9;
      }

      .checklist-builder-add button:hover {
        background: #64748b;
      }
    }

    /* Modal de edición */
    .edit-modal-overlay {
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      bottom: 0;
      background: rgba(0, 0, 0, 0.5);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 1000;
    }

    .edit-modal {
      background: var(--color-bg, #fffbf8);
      border-radius: 0.75rem;
      padding: 1.5rem;
      width: 90%;
      max-width: 400px;
      box-shadow: 0 20px 25px -5px rgba(0, 0, 0, 0.1);
    }

    .edit-modal h3 {
      margin: 0 0 1rem 0;
      font-size: 1.125rem;
    }

    .edit-modal .form-group {
      margin-bottom: 1rem;
    }

    .edit-modal label {
      display: block;
      font-size: 0.875rem;
      color: var(--color-text-secondary, #7a6e6a);
      margin-bottom: 0.25rem;
    }

    .edit-modal input,
    .edit-modal select,
    .edit-modal textarea {
      width: 100%;
      padding: 0.5rem 0.75rem;
      border: 1px solid var(--color-border, #ede4dd);
      border-radius: 0.375rem;
      font-size: 1rem;
      box-sizing: border-box;
    }

    .edit-modal input:focus,
    .edit-modal select:focus,
    .edit-modal textarea:focus {
      outline: none;
      border-color: var(--color-primary, #e07b5c);
    }

    .edit-modal textarea {
      resize: vertical;
      min-height: 60px;
      font-family: inherit;
    }

    .edit-modal-actions {
      display: flex;
      gap: 0.5rem;
      justify-content: flex-end;
      margin-top: 1.5rem;
    }

    .edit-modal-actions button {
      padding: 0.5rem 1rem;
      border-radius: 0.375rem;
      font-size: 0.875rem;
      cursor: pointer;
      transition: all 0.15s ease;
    }

    .btn-cancel {
      background: transparent;
      border: 1px solid var(--color-border, #ede4dd);
      color: var(--color-text-secondary, #7a6e6a);
    }

    .btn-cancel:hover {
      background: var(--color-bg-secondary, #fff5ee);
    }

    .btn-save {
      background: var(--color-primary, #e07b5c);
      border: none;
      color: white;
    }

    .btn-save:hover {
      background: var(--color-primary-dark, #c9624a);
    }

    @media (prefers-color-scheme: dark) {
      .edit-modal {
        background: #1e293b;
        color: #f1f5f9;
      }

      .edit-modal h3 {
        color: #f1f5f9;
      }

      .edit-modal label {
        color: #94a3b8;
      }

      .edit-modal input,
      .edit-modal select,
      .edit-modal textarea {
        background: #0f172a;
        border-color: #334155;
        color: #f1f5f9;
      }

      .edit-modal input::placeholder,
      .edit-modal textarea::placeholder {
        color: #64748b;
      }

      .edit-modal input:focus,
      .edit-modal select:focus,
      .edit-modal textarea:focus {
        border-color: var(--color-primary, #e07b5c);
      }

      .btn-cancel {
        border-color: #475569;
        color: #94a3b8;
      }

      .btn-cancel:hover {
        background: #334155;
        color: #f1f5f9;
      }
    }
  `;

  constructor() {
    super();
    this._componentId = `shopping-list-${Math.random().toString(36).substr(2, 9)}`;
    this.items = [];
    this.members = [];
    this.listType = 'shopping';
    this.readonly = false;
    this.groupByCategory = true;
    this.showChecked = true;
    this.showUnchecked = true;
    this.filterByAssignee = '';
    this.viewMode = 'table'; // 'table' por defecto
    this._collapsedCategories = {}; // Estado de categorías colapsadas
    this._categoryOrder = []; // Orden personalizado de categorías
    this._draggedCategory = null; // Categoría siendo arrastrada
    this._expandedItems = {};
    this._productImageMap = {};
    this._productCategoryMap = {};
    this.splitConfig = null;
    this.loading = true;
    this.loadError = null;
    this.newItemName = '';
    this.newItemQuantity = 1;
    this.newItemUnit = 'unidad';
    this.newItemNotes = '';
    this.newItemPriority = '';
    this.newItemIsChecklist = false;
    this.newChecklistItems = [];
    this.newChecklistItemText = '';
    this.newChecklistItemQuantity = 1;
    this.newChecklistItemUnit = 'unidad';
    this.suggestions = [];
    this.showSuggestions = false;
    this.selectedSuggestionIndex = -1;
    this.mode = 'shopping'; // Default to shopping mode
    this._shoppingView = false;
    this._isRecurring = false;
    this._activeShoppingId = null;
    this._shoppingShowBought = true;
    this._shoppingShowPending = true;
    this._historyView = false;
    this._history = { active: null, history: [] };
    this._historyLoading = false;
    this._historyDetail = null;
    this._historyDetailItems = [];
    this._shoppingItems = [];
    this._shoppingLoading = false;
    this._shoppingId = null;
    this._shoppingUnsub = null;
    this._listName = '';
    this._searchTimeout = null;
    this._unsubscribers = [];
    this._subscribedPath = null; // Para evitar suscripciones duplicadas
    // Estado de edición
    this.editingItem = null;
    this.editItemName = '';
    this.editItemQuantity = 1;
    this.editItemUnit = 'unidad';
    this.editItemNotes = '';
    this.editItemPriority = '';
    this.editItemIsChecklist = false;
    this.editChecklistItems = [];
    this.editChecklistItemText = '';
    this.editChecklistItemQuantity = 1;
    this.editChecklistItemUnit = 'unidad';
    // Categorías
    this._categories = [];
    this.newItemCategory = '';
    this.editItemCategory = '';
    this._showNewCategoryForm = false;
    this._newCategoryName = '';
    this._newCategoryIcon = '📦';
    this._newCategoryBgColor = CATEGORY_COLORS[0].bgColor;
    this._newCategoryTextColor = CATEGORY_COLORS[0].textColor;
    this._quickAddValue = '';
    this._duplicateWarnings = [];
    this._sortColumn = null;
    this._sortDirection = 'asc';
  }

  connectedCallback() {
    super.connectedCallback();
    eventBus.registerComponent(this._componentId);

    // Escuchar evento para abrir scanner
    this._handleOpenScanner = async () => {
      await this.updateComplete;
      const scanner = this.shadowRoot.querySelector('hc-ticket-scanner');
      if (scanner) scanner.open();
    };
    this.addEventListener('open-scanner', this._handleOpenScanner);

    // Esperar a que tengamos userId y listId
    if (this.userId && this.listId) {
      this._setupSubscriptions();
    }
  }

  updated(changedProperties) {
    if ((changedProperties.has('userId') || changedProperties.has('listId')) && this.userId && this.listId) {
      this._setupSubscriptions();
      this._loadPreferences();
    }
    // Recargar categorías cuando cambia el tipo de lista
    if (changedProperties.has('listType') && this.userId && this.listId) {
      this._loadCategories();
    }
    // Guardar preferencias cuando cambien (no durante la carga inicial)
    const prefProps = ['showChecked', 'showUnchecked', 'groupByCategory', 'viewMode', 'filterByAssignee'];
    const prefChanged = prefProps.some(prop => changedProperties.has(prop));
    const isInitialLoad = changedProperties.has('listId') || changedProperties.has('userId');
    if (prefChanged && this.listId && !isInitialLoad) {
      this._savePreferences();
    }
  }

  /**
   * Carga las preferencias de la lista desde localStorage
   */
  _loadPreferences() {
    if (!this.listId) return;
    try {
      const stored = localStorage.getItem(`prefs:${this.listId}`);
      if (stored) {
        const prefs = JSON.parse(stored);
        // Solo aplicar si existen en el objeto guardado
        if (typeof prefs.showChecked === 'boolean') this.showChecked = prefs.showChecked;
        if (typeof prefs.showUnchecked === 'boolean') this.showUnchecked = prefs.showUnchecked;
        if (typeof prefs.groupByCategory === 'boolean') this.groupByCategory = prefs.groupByCategory;
        if (prefs.viewMode) this.viewMode = prefs.viewMode;
        if (typeof prefs.filterByAssignee === 'string') this.filterByAssignee = prefs.filterByAssignee;
        if (prefs.collapsedCategories && typeof prefs.collapsedCategories === 'object') {
          this._collapsedCategories = prefs.collapsedCategories;
        }
        if (Array.isArray(prefs.categoryOrder)) {
          this._categoryOrder = prefs.categoryOrder;
        }
      }
    } catch {
      // Si hay error al parsear, ignorar y usar valores por defecto
    }
  }

  /**
   * Guarda las preferencias de la lista en localStorage
   */
  _savePreferences() {
    if (!this.listId) return;
    const prefs = {
      showChecked: this.showChecked,
      showUnchecked: this.showUnchecked,
      groupByCategory: this.groupByCategory,
      viewMode: this.viewMode,
      filterByAssignee: this.filterByAssignee,
      collapsedCategories: this._collapsedCategories,
      categoryOrder: this._categoryOrder
    };
    try {
      localStorage.setItem(`prefs:${this.listId}`, JSON.stringify(prefs));
    } catch {
      // Si localStorage no está disponible, ignorar
    }
  }

  /**
   * Alterna el estado colapsado de una categoría
   */
  _toggleCategoryCollapse(categoryId) {
    this._collapsedCategories = {
      ...this._collapsedCategories,
      [categoryId]: !this._collapsedCategories[categoryId]
    };
    this._savePreferences();
  }

  /**
   * Colapsa todas las categorías
   */
  _collapseAllCategories() {
    const collapsed = {};
    Object.keys(this._groupedItems).forEach(categoryId => {
      if (categoryId !== 'todos') collapsed[categoryId] = true;
    });
    this._collapsedCategories = collapsed;
    this._savePreferences();
  }

  /**
   * Expande todas las categorías
   */
  _expandAllCategories() {
    this._collapsedCategories = {};
    this._savePreferences();
  }

  /**
   * Comprueba si todas las categorías están colapsadas
   */
  get _allCategoriesCollapsed() {
    const categoryIds = Object.keys(this._groupedItems).filter(id => id !== 'todos');
    if (categoryIds.length === 0) return false;
    return categoryIds.every(id => this._collapsedCategories[id]);
  }

  /**
   * Alterna entre colapsar y expandir todas las categorías
   */
  _toggleAllCategories() {
    if (this._allCategoriesCollapsed) {
      this._expandAllCategories();
    } else {
      this._collapseAllCategories();
    }
  }

  /**
   * Handler para click en fila de categoría en tabla
   */
  _handleTableCategoryClick(e, categoryId) {
    // No colapsar si se está arrastrando
    if (this._draggedCategory) return;
    this._toggleCategoryCollapse(categoryId);
  }

  /**
   * Obtiene las categorías ordenadas según el orden personalizado
   */
  get _orderedGroupedItems() {
    const grouped = this._groupedItems;
    const categoryIds = Object.keys(grouped);

    // Si no hay orden personalizado, devolver en orden natural
    if (this._categoryOrder.length === 0) {
      return Object.entries(grouped);
    }

    // Ordenar según el orden guardado
    const ordered = [];

    // Primero añadir las categorías en el orden guardado
    this._categoryOrder.forEach(catId => {
      if (grouped[catId]) {
        ordered.push([catId, grouped[catId]]);
      }
    });

    // Añadir categorías nuevas que no estén en el orden guardado
    categoryIds.forEach(catId => {
      if (!this._categoryOrder.includes(catId)) {
        ordered.push([catId, grouped[catId]]);
      }
    });

    return ordered;
  }

  /**
   * Handler para inicio de drag de categoría
   */
  _handleCategoryDragStart(e, categoryId) {
    e.stopPropagation();
    this._draggedCategory = categoryId;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', categoryId);

    // Añadir clase dragging al elemento (soporta lista y tabla)
    requestAnimationFrame(() => {
      const target = e.target.closest('.category-group') || e.target.closest('.category-row');
      target?.classList.add('dragging');
    });
  }

  /**
   * Handler para fin de drag de categoría
   */
  _handleCategoryDragEnd(_e) {
    this._draggedCategory = null;

    // Limpiar clases de todos los elementos (lista y tabla)
    this.shadowRoot.querySelectorAll('.category-group, .category-row').forEach(el => {
      el.classList.remove('dragging', 'drag-over', 'drag-over-bottom');
    });
  }

  /**
   * Handler para cuando se arrastra sobre una categoría
   */
  _handleCategoryDragOver(e, categoryId) {
    e.preventDefault();
    if (!this._draggedCategory || this._draggedCategory === categoryId) return;

    e.dataTransfer.dropEffect = 'move';

    // Soportar lista (.category-group) y tabla (.category-row)
    const target = e.target.closest('.category-group') || e.target.closest('.category-row');
    if (!target) return;

    // Limpiar clases previas
    this.shadowRoot.querySelectorAll('.category-group, .category-row').forEach(el => {
      if (el !== target) {
        el.classList.remove('drag-over', 'drag-over-bottom');
      }
    });

    // Determinar si estamos en la parte superior o inferior
    const rect = target.getBoundingClientRect();
    const midpoint = rect.top + rect.height / 2;

    if (e.clientY < midpoint) {
      target.classList.add('drag-over');
      target.classList.remove('drag-over-bottom');
    } else {
      target.classList.add('drag-over-bottom');
      target.classList.remove('drag-over');
    }
  }

  /**
   * Handler para cuando se sale del área de drop
   */
  _handleCategoryDragLeave(e) {
    const target = e.target.closest('.category-group') || e.target.closest('.category-row');
    if (target && !target.contains(e.relatedTarget)) {
      target.classList.remove('drag-over', 'drag-over-bottom');
    }
  }

  /**
   * Handler para soltar categoría
   */
  _handleCategoryDrop(e, targetCategoryId) {
    e.preventDefault();
    e.stopPropagation();

    if (!this._draggedCategory || this._draggedCategory === targetCategoryId) {
      this._handleCategoryDragEnd(e);
      return;
    }

    const target = e.target.closest('.category-group') || e.target.closest('.category-row');
    const isBottom = target?.classList.contains('drag-over-bottom');

    // Obtener el orden actual
    const currentOrder = this._orderedGroupedItems.map(([id]) => id);

    // Quitar la categoría arrastrada de su posición actual
    const draggedIndex = currentOrder.indexOf(this._draggedCategory);
    if (draggedIndex > -1) {
      currentOrder.splice(draggedIndex, 1);
    }

    // Encontrar la nueva posición
    let targetIndex = currentOrder.indexOf(targetCategoryId);
    if (isBottom) {
      targetIndex += 1;
    }

    // Insertar en la nueva posición
    currentOrder.splice(targetIndex, 0, this._draggedCategory);

    // Guardar el nuevo orden
    this._categoryOrder = currentOrder;
    this._savePreferences();

    this._handleCategoryDragEnd(e);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this._unsubscribers.forEach(unsub => unsub());
    if (this._shoppingUnsub) { this._shoppingUnsub(); this._shoppingUnsub = null; }
    this._subscribedPath = null;
    eventBus.unregisterComponent(this._componentId);
    if (this._handleOpenScanner) {
      this.removeEventListener('open-scanner', this._handleOpenScanner);
    }
  }

  async _setupSubscriptions() {
    if (!this.userId || !this.listId) return;

    // Evitar suscripciones duplicadas al mismo path
    const newPath = `${this.userId}/${this.listId}`;
    if (this._subscribedPath === newPath) {
      return;
    }

    // Limpiar suscripciones anteriores y estado de error
    this._unsubscribers.forEach(unsub => unsub());
    this._unsubscribers = [];
    if (this._shoppingUnsub) { this._shoppingUnsub(); this._shoppingUnsub = null; }
    this._shoppingItems = [];
    this._activeShoppingId = null;
    this._subscribedPath = newPath;
    this.loadError = null;

    // La suscripción a la compra activa se dispara desde el snapshot de la lista
    // (cuando llega/cambia activeShoppingId), en _resubscribeActiveShopping.

    // Cargar categorías del grupo (con timeout)
    try {
      await withTimeout(this._loadCategories(), 10000, 'Cargar categorías');
    } catch (error) {
      console.error('[hc-shopping-list] Error cargando categorías:', error);
      // Continuar sin categorías
    }

    // Timeout para la primera carga de datos
    let hasReceivedItems = false;
    const loadTimeout = setTimeout(() => {
      if (!hasReceivedItems && this.loading) {
        this.loading = false;
        this.loadError = 'La conexión tardó demasiado. Verifica tu conexión a internet.';
        console.error('[hc-shopping-list] Timeout: no se recibieron datos en 15s');
      }
    }, 15000);

    // Suscribirse a la lista para obtener groupIds
    const listRef = doc(db, 'users', this.userId, 'lists', this.listId);
    const unsubList = onSnapshot(listRef, async (snapshot) => {
      if (snapshot.exists()) {
        const listData = snapshot.data();
        const groupIds = listData.groupIds || [];

        // Nombre de la lista (para nombrar la compra)
        this._listName = listData.name || '';

        // Modo recurrente (catálogo + compras) y puntero a la compra activa.
        this._isRecurring = !!listData.isRecurring;
        const nextActiveId = listData.activeShoppingId || null;
        if (nextActiveId !== this._activeShoppingId) {
          this._activeShoppingId = nextActiveId;
          this._resubscribeActiveShopping();
        }

        // Cargar configuración de reparto
        this.splitConfig = listData.splitConfig || null;

        // Cargar miembros de todos los grupos
        try {
          await withTimeout(this._loadMembersFromGroups(groupIds), 10000, 'Cargar miembros');
        } catch (error) {
          console.error('Error cargando miembros:', error);
        }
      }
    }, (error) => {
      console.error('Error en suscripción a lista:', error);
    });
    this._unsubscribers.push(unsubList);

    // Suscribirse a los items de la lista
    const itemsRef = collection(db, 'users', this.userId, 'lists', this.listId, 'items');
    const q = query(itemsRef, orderBy('createdAt', 'desc'));

    const unsubItems = onSnapshot(q, (snapshot) => {
      hasReceivedItems = true;
      clearTimeout(loadTimeout);
      const items = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      this.items = items;
      this._loadProductImagesForItems(items);
      this.loading = false;
      this.loadError = null;
    }, (error) => {
      clearTimeout(loadTimeout);
      console.error('Error en suscripción a items:', error);
      this.loading = false;
      this.loadError = 'Error al cargar los items. ' + (error.message || '');
    });
    this._unsubscribers.push(unsubItems);

    // Guardar timeout para poder cancelarlo
    this._unsubscribers.push(() => clearTimeout(loadTimeout));
  }

  async _loadMembersFromGroups(groupIds) {
    if (!groupIds || groupIds.length === 0) {
      this.members = [];
      return;
    }

    try {
      const allMembers = new Map();

      for (const groupId of groupIds) {
        const groupDoc = await getDoc(doc(db, 'groups', groupId));
        if (groupDoc.exists()) {
          const groupData = groupDoc.data();
          const membersMap = groupData.members || {};

          Object.entries(membersMap).forEach(([uid, memberData]) => {
            if (!allMembers.has(uid)) {
              allMembers.set(uid, {
                id: uid,
                displayName: memberData.displayName,
                email: memberData.email,
                photoURL: memberData.photoURL
              });
            }
          });
        }
      }

      // Desambiguar nombres duplicados
      const members = Array.from(allMembers.values());
      const nameCount = {};
      members.forEach(m => {
        const name = m.displayName?.split(' ')[0] || m.email;
        nameCount[name] = (nameCount[name] || 0) + 1;
      });

      const nameIndex = {};
      this.members = members.map(m => {
        const firstName = m.displayName?.split(' ')[0] || m.email;
        if (nameCount[firstName] > 1) {
          nameIndex[firstName] = (nameIndex[firstName] || 0) + 1;
          return { ...m, shortName: `${firstName} (${nameIndex[firstName]})` };
        }
        return { ...m, shortName: firstName };
      });
    } catch (error) {
      console.error('Error loading members:', error);
      this.members = [];
    }
  }

  async _loadProductImagesForItems(items) {
    if (this.listType !== 'shopping') return;

    const groupId = getCurrentGroupId();
    if (!groupId) return;

    const productIds = Array.from(new Set(
      items.map(item => item.productId).filter(Boolean)
    ));

    try {
      const products = await Promise.all(
        productIds.map((id) => getProduct(groupId, id).catch(() => null))
      );

      const nextMap = { ...this._productImageMap };
      const nextCategoryMap = { ...this._productCategoryMap };
      products.forEach((product, index) => {
        const productId = productIds[index];
        nextMap[productId] = product?.imageUrl || null;
        nextCategoryMap[productId] = product?.category || null;
      });

      this._productImageMap = nextMap;
      this._productCategoryMap = nextCategoryMap;
    } catch (error) {
      console.warn('Error loading product images:', error);
    }
  }

  _getProductImageUrl(item) {
    if (!item?.productId) return null;
    return this._productImageMap[item.productId] || null;
  }

  _getItemCategory(item) {
    if (item?.productId && this._productCategoryMap[item.productId]) {
      return this._productCategoryMap[item.productId];
    }
    return item?.category || 'otros';
  }

  _withProductImage(item) {
    const imageUrl = this._getProductImageUrl(item);
    return imageUrl ? { ...item, productImageUrl: imageUrl } : item;
  }

  async _loadCategories() {
    try {
      const groupId = getCurrentGroupId();
      if (!groupId) {
        // Si no hay grupo, usar categorías por defecto
        this._categories = this.listType === 'shopping'
          ? DEFAULT_SHOPPING_CATEGORIES.map(c => ({ ...c, isDefault: true }))
          : [];
        return;
      }

      this._categories = await getCategoriesForList(groupId, this.listType);
    } catch (error) {
      console.error('Error loading categories:', error);
      this._categories = this.listType === 'shopping'
        ? DEFAULT_SHOPPING_CATEGORIES.map(c => ({ ...c, isDefault: true }))
        : [];
    }
  }

  get _checkedCount() {
    return this.items.filter(i => i.checked).length;
  }

  get _progress() {
    if (this.items.length === 0) return 0;
    return Math.round((this._checkedCount / this.items.length) * 100);
  }

  get _groupedItems() {
    if (!this.groupByCategory) {
      return { 'todos': this._filteredItems };
    }

    const groups = {};
    this._filteredItems.forEach(item => {
      const category = this._getItemCategory(item);
      if (!groups[category]) {
        groups[category] = [];
      }
      groups[category].push(item);
    });

    return groups;
  }

  get _filteredItems() {
    let filtered = this.items;

    // Dos toggles independientes: mostrar marcados y/o sin marcar.
    // Con ambos activos se ven todos; con ninguno, ninguno.
    filtered = filtered.filter(i => (i.checked ? this.showChecked : this.showUnchecked));

    if (this.filterByAssignee) {
      if (this.filterByAssignee === 'unassigned') {
        filtered = filtered.filter(i => !i.assignedTo);
      } else {
        filtered = filtered.filter(i => i.assignedTo === this.filterByAssignee);
      }
    }

    return filtered;
  }

  async _handleAddItem(e) {
    e.preventDefault();

    const name = this.newItemName.trim();
    if (!name || !this.userId || !this.listId) return;

    const isAgnostic = this.listType === 'agnostic';

    try {
      const itemsRef = collection(db, 'users', this.userId, 'lists', this.listId, 'items');

      // Determinar la categoría
      let category = null;
      if (this.newItemCategory) {
        category = this.newItemCategory;
      } else if (this._selectedProduct?.category) {
        category = this._selectedProduct.category;
      }

      // Datos base del item
      const itemData = {
        name,
        category,
        checked: false,
        createdAt: serverTimestamp(),
        createdBy: this.userId,
        itemType: isAgnostic ? 'general' : 'shopping'
      };

      // Añadir campos específicos según el tipo de lista
      if (isAgnostic) {
        itemData.notes = this.newItemNotes || null;
        itemData.priority = this.newItemPriority || null;
      } else if (!this.newItemIsChecklist) {
        itemData.quantity = this.newItemQuantity || 1;
        itemData.unit = this.newItemUnit || 'unidad';

        // Sincronizar con el catálogo de productos del grupo
        const groupId = getCurrentGroupId();
        if (groupId) {
          // Si ya seleccionó un producto, usar su ID; si no, buscar/crear
          if (this._selectedProduct?.id) {
            itemData.productId = this._selectedProduct.id;
          } else {
            const productId = await this._syncWithProductCatalog(groupId, name, category, itemData.unit);
            if (productId) {
              itemData.productId = productId;
            }
          }
        }
      }

      // Si es sublista, añadir el checklist (para cualquier tipo de lista)
      if (this.newItemIsChecklist && this.newChecklistItems.length > 0) {
        itemData.isChecklist = true;
        itemData.checklist = this.newChecklistItems;
      }

      await addDoc(itemsRef, itemData);

      // Actualizar contador de la lista
      const listRef = doc(db, 'users', this.userId, 'lists', this.listId);
      await updateDoc(listRef, {
        itemCount: increment(1),
        updatedAt: serverTimestamp()
      });

      // Resetear formulario
      this.newItemName = '';
      this.newItemQuantity = 1;
      this.newItemUnit = 'unidad';
      this.newItemNotes = '';
      this.newItemPriority = '';
      this.newItemCategory = '';
      this.newItemIsChecklist = false;
      this.newChecklistItems = [];
      this.newChecklistItemText = '';
      this.newChecklistItemQuantity = 1;
      this.newChecklistItemUnit = 'unidad';
      this.suggestions = [];
      this.showSuggestions = false;
      this._selectedProduct = null;
      this._duplicateWarnings = [];
    } catch (error) {
      console.error('Error adding item:', error);
    }
  }

  /**
   * Sincroniza un item con el catálogo de productos del grupo
   * @returns {string|null} productId del producto encontrado/creado
   */
  async _handleItemNotFound(e) {
    const { itemId, notFound } = e.detail;
    if (!this.userId || !this.listId) return;

    try {
      const itemRef = doc(db, 'users', this.userId, 'lists', this.listId, 'items', itemId);
      // "No encontrado" nunca cuenta como comprado (no descuadra el ticket).
      await updateDoc(itemRef, {
        notFound,
        ...(notFound ? { checked: false, checkedBy: null, checkedAt: null } : {})
      });

      const listRef = doc(db, 'users', this.userId, 'lists', this.listId);
      await updateDoc(listRef, { updatedAt: serverTimestamp(), updatedBy: getCurrentUser()?.uid });
    } catch (error) {
      console.error('Error marcando item como no encontrado:', error);
    }
  }

  async _syncWithProductCatalog(groupId, name, category, unit) {
    try {
      if (!name?.trim()) return null;

      // Buscar o crear el producto en el catálogo
      const product = await findOrCreateProduct(groupId, name, {
        category: category || 'otros',
        defaultUnit: unit || 'unidad'
      });

      return product?.id || null;
    } catch (error) {
      // Error silencioso - no es crítico si falla
      console.warn('Could not sync product to catalog:', error);
      return null;
    }
  }

  /**
   * Migra todos los items de la lista actual que no tienen productId
   * Crea los productos en el catálogo y vincula los items
   * @returns {Object} Estadísticas de la migración
   */
  async migrateItemsToProducts() {
    const groupId = getCurrentGroupId();
    if (!groupId || !this.userId || !this.listId) {
      return { error: 'Faltan datos necesarios', migrated: 0 };
    }

    const isAgnostic = this.listType === 'agnostic';
    if (isAgnostic) {
      return { error: 'Solo para listas de compra', migrated: 0 };
    }

    const stats = { migrated: 0, skipped: 0, errors: 0 };

    // Filtrar items sin productId
    const itemsToMigrate = this.items.filter(item =>
      !item.productId && item.itemType !== 'general'
    );

    for (const item of itemsToMigrate) {
      try {
        const productId = await this._syncWithProductCatalog(
          groupId,
          item.name,
          item.category,
          item.unit
        );

        if (productId) {
          // Actualizar el item con el productId
          const itemRef = doc(db, 'users', this.userId, 'lists', this.listId, 'items', item.id);
          await updateDoc(itemRef, { productId });
          stats.migrated++;
        } else {
          stats.skipped++;
        }
      } catch (error) {
        console.warn('Error migrating item:', item.name, error);
        stats.errors++;
      }
    }

    return stats;
  }

  async _handleToggleItem(e) {
    const { itemId, checked } = e.detail;

    if (!this.userId || !this.listId) return;

    try {
      const itemRef = doc(db, 'users', this.userId, 'lists', this.listId, 'items', itemId);
      const user = getCurrentUser();

      await updateDoc(itemRef, {
        checked,
        checkedBy: checked ? user?.uid : null,
        checkedAt: checked ? serverTimestamp() : null,
        // Comprar un producto cancela el estado de "no encontrado"
        ...(checked ? { notFound: false } : {})
      });

      // Actualizar timestamp de la lista
      const listRef = doc(db, 'users', this.userId, 'lists', this.listId);
      await updateDoc(listRef, { updatedAt: serverTimestamp(), updatedBy: getCurrentUser()?.uid });

      // Incrementar contador de compras del producto (solo listas de compra, solo al marcar)
      if (checked && this.listType !== 'agnostic') {
        const item = this.items.find(i => i.id === itemId);
        if (item?.name) {
          const groupId = getCurrentGroupId();
          if (groupId) {
            // No bloquear, ejecutar en background
            incrementProductPurchaseByName(groupId, item.name).catch(err => {
              console.warn('Error incrementando purchaseCount:', err);
            });
          }
        }
      }
    } catch (error) {
      console.error('Error toggling item:', error);
    }
  }

  async _handleRemoveItem(e) {
    const { itemId } = e.detail;

    if (!this.userId || !this.listId) return;

    try {
      const itemRef = doc(db, 'users', this.userId, 'lists', this.listId, 'items', itemId);
      await deleteDoc(itemRef);

      // Actualizar contador de la lista
      const listRef = doc(db, 'users', this.userId, 'lists', this.listId);
      await updateDoc(listRef, {
        itemCount: increment(-1),
        updatedAt: serverTimestamp()
      });
    } catch (error) {
      console.error('Error removing item:', error);
    }
  }

  async _handleAssignItem(e) {
    const { itemId, assignedTo } = e.detail;

    if (!this.userId || !this.listId) return;

    try {
      const itemRef = doc(db, 'users', this.userId, 'lists', this.listId, 'items', itemId);
      await updateDoc(itemRef, {
        assignedTo: assignedTo,
        assignedAt: assignedTo ? serverTimestamp() : null
      });

      // Actualizar timestamp de la lista
      const listRef = doc(db, 'users', this.userId, 'lists', this.listId);
      await updateDoc(listRef, { updatedAt: serverTimestamp(), updatedBy: getCurrentUser()?.uid });
    } catch (error) {
      console.error('Error assigning item:', error);
    }
  }

  // Manejadores de sublista/checklist
  async _handleChecklistToggle(e) {
    const { itemId, checklistIndex, checked } = e.detail;

    if (!this.userId || !this.listId) return;

    try {
      // Encontrar el item actual
      const item = this.items.find(i => i.id === itemId);
      if (!item || !item.checklist) return;

      // Crear una copia del checklist con el cambio
      const updatedChecklist = [...item.checklist];
      updatedChecklist[checklistIndex] = {
        ...updatedChecklist[checklistIndex],
        checked
      };

      // Calcular estado del item padre basado en la sublista
      const allChecked = updatedChecklist.every(i => i.checked);
      const someChecked = updatedChecklist.some(i => i.checked);

      const itemRef = doc(db, 'users', this.userId, 'lists', this.listId, 'items', itemId);
      await updateDoc(itemRef, {
        checklist: updatedChecklist,
        checked: allChecked,
        partiallyChecked: someChecked && !allChecked,
        updatedAt: serverTimestamp()
      });

      // Actualizar timestamp de la lista
      const listRef = doc(db, 'users', this.userId, 'lists', this.listId);
      await updateDoc(listRef, { updatedAt: serverTimestamp(), updatedBy: getCurrentUser()?.uid });
    } catch (error) {
      console.error('Error toggling checklist item:', error);
    }
  }

  async _handleChecklistAdd(e) {
    const { itemId, text, quantity, unit } = e.detail;

    if (!this.userId || !this.listId || !text.trim()) return;

    try {
      // Encontrar el item actual
      const item = this.items.find(i => i.id === itemId);
      const currentChecklist = item?.checklist || [];

      // Añadir nuevo elemento al checklist
      const newItem = {
        text: text.trim(),
        checked: false
      };

      if (this.listType === 'shopping') {
        newItem.quantity = quantity || 1;
        newItem.unit = unit || 'unidad';
      }

      const updatedChecklist = [...currentChecklist, newItem];

      const itemRef = doc(db, 'users', this.userId, 'lists', this.listId, 'items', itemId);
      await updateDoc(itemRef, {
        checklist: updatedChecklist,
        updatedAt: serverTimestamp()
      });

      // Actualizar timestamp de la lista
      const listRef = doc(db, 'users', this.userId, 'lists', this.listId);
      await updateDoc(listRef, { updatedAt: serverTimestamp(), updatedBy: getCurrentUser()?.uid });
    } catch (error) {
      console.error('Error adding checklist item:', error);
    }
  }

  async _handleChecklistRemove(e) {
    const { itemId, checklistIndex } = e.detail;

    if (!this.userId || !this.listId) return;

    try {
      // Encontrar el item actual
      const item = this.items.find(i => i.id === itemId);
      if (!item || !item.checklist) return;

      // Crear una copia del checklist sin el elemento eliminado
      const updatedChecklist = item.checklist.filter((_, index) => index !== checklistIndex);

      // Recalcular estado del item padre
      const allChecked = updatedChecklist.length > 0 && updatedChecklist.every(i => i.checked);
      const someChecked = updatedChecklist.some(i => i.checked);

      const itemRef = doc(db, 'users', this.userId, 'lists', this.listId, 'items', itemId);
      await updateDoc(itemRef, {
        checklist: updatedChecklist,
        checked: allChecked,
        partiallyChecked: someChecked && !allChecked,
        updatedAt: serverTimestamp()
      });

      // Actualizar timestamp de la lista
      const listRef = doc(db, 'users', this.userId, 'lists', this.listId);
      await updateDoc(listRef, { updatedAt: serverTimestamp(), updatedBy: getCurrentUser()?.uid });
    } catch (error) {
      console.error('Error removing checklist item:', error);
    }
  }

  async _handleChecklistUpdate(e) {
    const { itemId, checklistIndex, text, quantity, unit } = e.detail;

    if (!this.userId || !this.listId) return;

    try {
      const item = this.items.find(i => i.id === itemId);
      if (!item || !item.checklist) return;

      const updatedChecklist = item.checklist.map((checkItem, index) => {
        if (index !== checklistIndex) return checkItem;

        const updated = { ...checkItem };

        if (typeof text === 'string') {
          const trimmed = text.trim();
          if (trimmed) {
            updated.text = trimmed;
          }
        }

        if (this.listType === 'shopping') {
          if (typeof quantity !== 'undefined') {
            updated.quantity = parseInt(quantity, 10) || 1;
          }
          if (typeof unit === 'string' && unit) {
            updated.unit = unit;
          }
        }

        return updated;
      });

      const itemRef = doc(db, 'users', this.userId, 'lists', this.listId, 'items', itemId);
      await updateDoc(itemRef, {
        checklist: updatedChecklist,
        updatedAt: serverTimestamp()
      });

      const listRef = doc(db, 'users', this.userId, 'lists', this.listId);
      await updateDoc(listRef, { updatedAt: serverTimestamp(), updatedBy: getCurrentUser()?.uid });
    } catch (error) {
      console.error('Error updating checklist item:', error);
    }
  }

  _handleEditItem(e) {
    const { item } = e.detail;
    this.editingItem = item;
    this.editItemName = item.name;
    this.editItemQuantity = item.quantity || 1;
    this.editItemUnit = item.unit || 'unidad';
    this.editItemNotes = item.notes || '';
    this.editItemPriority = item.priority || '';
    this.editItemCategory = this._getItemCategory(item) || '';
    // Cargar datos de sublista
    this.editItemIsChecklist = item.isChecklist || false;
    if (item.checklist && this.listType === 'shopping') {
      this.editChecklistItems = item.checklist.map((checkItem) => ({
        ...checkItem,
        quantity: checkItem.quantity ?? 1,
        unit: checkItem.unit || 'unidad'
      }));
    } else {
      this.editChecklistItems = item.checklist ? [...item.checklist] : [];
    }
    this.editChecklistItemText = '';
    this.editChecklistItemQuantity = 1;
    this.editChecklistItemUnit = 'unidad';
  }

  _handleCancelEdit() {
    this.editingItem = null;
    this.editItemName = '';
    this.editItemQuantity = 1;
    this.editItemUnit = 'unidad';
    this.editItemNotes = '';
    this.editItemPriority = '';
    this.editItemCategory = '';
    this.editItemIsChecklist = false;
    this.editChecklistItems = [];
    this.editChecklistItemText = '';
    this.editChecklistItemQuantity = 1;
    this.editChecklistItemUnit = 'unidad';
    this._showNewCategoryForm = false;
  }

  async _handleSaveEdit(e) {
    e.preventDefault();

    if (!this.editingItem || !this.userId || !this.listId) return;

    const isAgnostic = this.listType === 'agnostic';

    try {
      const itemRef = doc(db, 'users', this.userId, 'lists', this.listId, 'items', this.editingItem.id);

      const updates = {
        name: this.editItemName.trim(),
        category: this.editItemCategory || null,
        updatedAt: serverTimestamp()
      };

      if (isAgnostic) {
        updates.notes = this.editItemNotes || null;
        updates.priority = this.editItemPriority || null;
      } else if (!this.editItemIsChecklist) {
        updates.quantity = this.editItemQuantity || 1;
        updates.unit = this.editItemUnit || 'unidad';
      } else {
        updates.quantity = null;
        updates.unit = null;
      }

      // Datos de sublista (para cualquier tipo de lista)
      updates.isChecklist = this.editItemIsChecklist;
      updates.checklist = this.editItemIsChecklist ? this.editChecklistItems : null;
      // Recalcular estado checked si es sublista
      if (this.editItemIsChecklist && this.editChecklistItems.length > 0) {
        const checkedCount = this.editChecklistItems.filter(i => i.checked).length;
        const total = this.editChecklistItems.length;
        updates.checked = checkedCount === total;
        updates.partiallyChecked = checkedCount > 0 && checkedCount < total;
      }

      await updateDoc(itemRef, updates);

      // Actualizar timestamp de la lista
      const listRef = doc(db, 'users', this.userId, 'lists', this.listId);
      await updateDoc(listRef, { updatedAt: serverTimestamp(), updatedBy: getCurrentUser()?.uid });

      this._handleCancelEdit();
    } catch (error) {
      console.error('Error updating item:', error);
    }
  }

  _handleFilterChange(e) {
    this.filterByAssignee = e.target.value;
  }

  _findDuplicates(searchText) {
    // Matching robusto (ignora acentos, mayúsculas y espacios) para no repetir
    // productos que ya existen con ligeras variaciones de escritura.
    return findMatches(searchText, this.items, { threshold: 0.5, limit: 5 });
  }

  _getCategoryIcon(categoryId) {
    const cat = this._categories.find(c => c.id === categoryId);
    if (cat) return cat.icon || '📦';

    // Fallback a categorías por defecto
    const defaultCat = DEFAULT_SHOPPING_CATEGORIES.find(c => c.id === categoryId);
    return defaultCat?.icon || '📦';
  }

  _getCategoryName(categoryId) {
    const cat = this._categories.find(c => c.id === categoryId);
    if (cat) return cat.name;

    // Fallback a categorías por defecto
    const defaultCat = DEFAULT_SHOPPING_CATEGORIES.find(c => c.id === categoryId);
    return defaultCat?.name || categoryId;
  }

  _getCategoryById(categoryId) {
    return this._categories.find(c => c.id === categoryId);
  }

  _handleNotesChange(e) {
    this.newItemNotes = e.target.value;
  }

  _handlePriorityChange(e) {
    this.newItemPriority = e.target.value;
  }

  _handleCategoryChange(e) {
    const value = e.target.value;
    if (value === '__new__') {
      this._openNewCategoryForm();
    } else {
      this.newItemCategory = value;
    }
  }

  _handleEditCategoryChange(e) {
    const value = e.target.value;
    if (value === '__new__') {
      this._openNewCategoryForm();
    } else {
      this.editItemCategory = value;
    }
  }

  _openNewCategoryForm() {
    this._showNewCategoryForm = true;
    this._newCategoryName = '';
    this._newCategoryIcon = '📦';
    const nextColor = getNextAvailableColor(this._categories);
    this._newCategoryBgColor = nextColor.bgColor;
    this._newCategoryTextColor = nextColor.textColor;
  }

  _closeNewCategoryForm() {
    this._showNewCategoryForm = false;
    this._newCategoryName = '';
  }

  _handleNewCategoryNameChange(e) {
    this._newCategoryName = e.target.value;
  }

  _handleNewCategoryIconChange(e) {
    this._newCategoryIcon = e.target.value;
  }

  _selectCategoryColor(color) {
    this._newCategoryBgColor = color.bgColor;
    this._newCategoryTextColor = color.textColor;
  }

  async _handleCreateCategory() {
    if (!this._newCategoryName.trim()) return;

    try {
      const groupId = getCurrentGroupId();
      if (!groupId) {
        console.error('No group ID found');
        return;
      }

      const newCategoryId = await createGroupCategory(groupId, {
        name: this._newCategoryName.trim(),
        icon: this.listType === 'shopping' ? this._newCategoryIcon : null,
        bgColor: this._newCategoryBgColor,
        textColor: this._newCategoryTextColor,
        listType: this.listType
      }, this.userId);

      // Recargar categorías
      await this._loadCategories();

      // Seleccionar la nueva categoría
      if (this.editingItem) {
        this.editItemCategory = newCategoryId;
      } else {
        this.newItemCategory = newCategoryId;
      }

      this._closeNewCategoryForm();
    } catch (error) {
      console.error('Error creating category:', error);
    }
  }

  _handleIsChecklistChange(e) {
    this.newItemIsChecklist = e.target.checked;
    if (!e.target.checked) {
      this.newChecklistItems = [];
      this.newChecklistItemText = '';
      this.newChecklistItemQuantity = 1;
      this.newChecklistItemUnit = 'unidad';
    }
  }

  _handleNewChecklistItemTextChange(e) {
    this.newChecklistItemText = e.target.value;
  }

  _handleAddChecklistBuilderItem(e) {
    e?.preventDefault();
    if (!this.newChecklistItemText.trim()) return;

    const checklistItem = {
      text: this.newChecklistItemText.trim(),
      checked: false
    };

    if (this.listType === 'shopping') {
      checklistItem.quantity = this.newChecklistItemQuantity || 1;
      checklistItem.unit = this.newChecklistItemUnit || 'unidad';
    }

    this.newChecklistItems = [...this.newChecklistItems, checklistItem];
    this.newChecklistItemText = '';
    this.newChecklistItemQuantity = 1;
    this.newChecklistItemUnit = 'unidad';
  }

  _handleRemoveChecklistBuilderItem(index) {
    this.newChecklistItems = this.newChecklistItems.filter((_, i) => i !== index);
  }

  _handleChecklistBuilderKeydown(e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      this._handleAddChecklistBuilderItem();
    }
  }

  // Métodos para el checklist builder en modo edición
  _handleEditIsChecklistChange(e) {
    this.editItemIsChecklist = e.target.checked;
    if (!this.editItemIsChecklist) {
      this.editChecklistItems = [];
      this.editChecklistItemText = '';
      this.editChecklistItemQuantity = 1;
      this.editChecklistItemUnit = 'unidad';
    }
  }

  _handleEditChecklistItemTextChange(e) {
    this.editChecklistItemText = e.target.value;
  }

  _handleAddEditChecklistItem(e) {
    e?.preventDefault();
    if (!this.editChecklistItemText.trim()) return;

    const checklistItem = {
      text: this.editChecklistItemText.trim(),
      checked: false
    };

    if (this.listType === 'shopping') {
      checklistItem.quantity = this.editChecklistItemQuantity || 1;
      checklistItem.unit = this.editChecklistItemUnit || 'unidad';
    }

    this.editChecklistItems = [...this.editChecklistItems, checklistItem];
    this.editChecklistItemText = '';
    this.editChecklistItemQuantity = 1;
    this.editChecklistItemUnit = 'unidad';
  }

  _handleRemoveEditChecklistItem(index) {
    this.editChecklistItems = this.editChecklistItems.filter((_, i) => i !== index);
  }

  _handleEditChecklistBuilderKeydown(e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      this._handleAddEditChecklistItem();
    }
  }

  _handleEditChecklistItemTextUpdate(index, value) {
    this.editChecklistItems = this.editChecklistItems.map((item, i) =>
      i === index ? { ...item, text: value } : item
    );
  }

  _handleEditChecklistItemQuantityUpdate(index, value) {
    const quantity = parseInt(value, 10) || 1;
    this.editChecklistItems = this.editChecklistItems.map((item, i) =>
      i === index ? { ...item, quantity } : item
    );
  }

  _handleEditChecklistItemUnitUpdate(index, value) {
    this.editChecklistItems = this.editChecklistItems.map((item, i) =>
      i === index ? { ...item, unit: value } : item
    );
  }

  async _handleInputChange(e) {
    this.newItemName = e.target.value;
    this._selectedProduct = null;

    // Buscar duplicados en la lista actual
    this._duplicateWarnings = this._findDuplicates(e.target.value);

    // Debounce search
    if (this._searchTimeout) {
      clearTimeout(this._searchTimeout);
    }

    const query = e.target.value.trim();
    if (query.length < 2) {
      this.suggestions = [];
      this.showSuggestions = false;
      return;
    }

    this._searchTimeout = setTimeout(async () => {
      try {
        const groupId = getCurrentGroupId();
        if (groupId) {
          const results = await searchProducts(groupId, query, 5);
          this.suggestions = results;
          this.showSuggestions = results.length > 0;
          this.selectedSuggestionIndex = -1;
        }
      } catch (error) {
        console.warn('Error searching products:', error);
      }
    }, 200);
  }

  _handleQuickAddInput(e) {
    this._quickAddValue = e.target.value;
    this._duplicateWarnings = this._findDuplicates(e.target.value);
  }

  _handleKeyDown(e) {
    if (this.showSuggestions) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        this.selectedSuggestionIndex = Math.min(
          this.selectedSuggestionIndex + 1,
          this.suggestions.length - 1
        );
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        this.selectedSuggestionIndex = Math.max(this.selectedSuggestionIndex - 1, -1);
      } else if (e.key === 'Enter' && this.selectedSuggestionIndex >= 0) {
        e.preventDefault();
        this._selectSuggestion(this.suggestions[this.selectedSuggestionIndex]);
      } else if (e.key === 'Escape') {
        this.showSuggestions = false;
        this.selectedSuggestionIndex = -1;
      } else if (e.key === 'Enter') {
        this.showSuggestions = false;
        this._handleAddItem(e);
      }
    } else if (e.key === 'Enter') {
      this._handleAddItem(e);
    }
  }

  _selectSuggestion(product) {
    this.newItemName = product.name;
    this._selectedProduct = product;

    // Usar valores por defecto del producto si los tiene
    if (product.defaultUnit) {
      this.newItemUnit = product.defaultUnit;
    }
    if (product.defaultQuantity) {
      this.newItemQuantity = product.defaultQuantity;
    }
    if (product.category) {
      this.newItemCategory = product.category;
    }

    this.showSuggestions = false;
    this.selectedSuggestionIndex = -1;
  }

  _handleQuantityChange(e) {
    this.newItemQuantity = parseInt(e.target.value) || 1;
  }

  _handleUnitChange(e) {
    this.newItemUnit = e.target.value;
  }

  _handleInputBlur() {
    // Delay to allow click on suggestion
    setTimeout(() => {
      this.showSuggestions = false;
    }, 200);
  }

  _handleInputFocus() {
    if (this.suggestions.length > 0) {
      this.showSuggestions = true;
    }
  }

  _setMode(newMode) {
    // Si es readonly, forzar modo shopping
    if (this.readonly && newMode === 'edit') {
      return;
    }
    this.mode = newMode;
  }

  async _markAllItems() {
    if (!this.userId || !this.listId || this.items.length === 0) return;

    const user = getCurrentUser();
    const uncheckedItems = this.items.filter(i => !i.checked);

    try {
      const promises = uncheckedItems.map(item => {
        const itemRef = doc(db, 'users', this.userId, 'lists', this.listId, 'items', item.id);
        return updateDoc(itemRef, {
          checked: true,
          checkedBy: user?.uid || null,
          checkedAt: serverTimestamp()
        });
      });

      await Promise.all(promises);

      // Actualizar timestamp de la lista
      const listRef = doc(db, 'users', this.userId, 'lists', this.listId);
      await updateDoc(listRef, { updatedAt: serverTimestamp(), updatedBy: getCurrentUser()?.uid });
    } catch (error) {
      console.error('Error marking all items:', error);
    }
  }

  async _unmarkAllItems() {
    if (!this.userId || !this.listId || this.items.length === 0) return;

    const checkedItems = this.items.filter(i => i.checked);

    try {
      const promises = checkedItems.map(item => {
        const itemRef = doc(db, 'users', this.userId, 'lists', this.listId, 'items', item.id);
        return updateDoc(itemRef, {
          checked: false,
          checkedBy: null,
          checkedAt: null
        });
      });

      await Promise.all(promises);

      // Actualizar timestamp de la lista
      const listRef = doc(db, 'users', this.userId, 'lists', this.listId);
      await updateDoc(listRef, { updatedAt: serverTimestamp(), updatedBy: getCurrentUser()?.uid });
    } catch (error) {
      console.error('Error unmarking all items:', error);
    }
  }

  async _handleTicketApplied(e) {
    // El ticket ha sido aplicado, la lista se actualiza automáticamente via onSnapshot
    // Guardamos el ticket en el historial
    const { ticketData, imageUrl } = e.detail || {};
    if (ticketData && this.userId && this.listId) {
      try {
        const { saveTicketToHistory } = await import('/js/tickets.js');
        const groupId = getCurrentGroupId();
        await saveTicketToHistory({
          userId: this.userId,
          listId: this.listId,
          groupId,
          ticketData,
          imageUrl: imageUrl || null
        });
      } catch (error) {
        console.error('Error saving ticket to history:', error);
      }
    }
  }

  async _handleSaveSplitConfig(e) {
    const { percentages } = e.detail;
    try {
      const listRef = doc(db, 'users', this.userId, 'lists', this.listId);
      await updateDoc(listRef, {
        splitConfig: { percentages },
        updatedAt: serverTimestamp(),
        updatedBy: getCurrentUser()?.uid
      });
    } catch (error) {
      console.error('Error saving split config:', error);
    }
  }

  async _toggleAllItems() {
    // Acción destructiva sobre TODA la lista: siempre confirmar antes.
    const allChecked = this._checkedCount === this.items.length;
    const { modal } = await import('/js/modal.js');
    const confirmed = await modal.confirm({
      title: allChecked ? 'Desmarcar todos' : 'Marcar todos',
      message: allChecked
        ? '¿Seguro que quieres desmarcar TODOS los productos de la lista?'
        : '¿Seguro que quieres marcar TODOS los productos como completados? Perderás la selección actual de lo pendiente.',
      confirmText: allChecked ? 'Sí, desmarcar todos' : 'Sí, marcar todos',
      cancelText: 'Cancelar',
      danger: true
    });
    if (!confirmed) return;

    if (allChecked) {
      this._unmarkAllItems();
    } else {
      this._markAllItems();
    }
  }

  async _handleQuickAdd(e) {
    e.preventDefault();
    const name = (this._quickAddValue || '').trim();
    if (!name || !this.userId || !this.listId) return;

    const isAgnostic = this.listType === 'agnostic';
    const isCatalog = !isAgnostic && this._isRecurring;

    // Si ya existe (nombre igual ignorando acentos/mayúsculas), no duplicar:
    // aplicar la acción del contexto sobre el producto existente.
    const existing = findExactMatch(name, this.items);
    if (existing) {
      const { toast } = await import('/js/toast.js');
      if (isCatalog) {
        if (this._shoppingItemIds.has(existing.id)) {
          toast.info(`«${existing.name}» ya está en la compra`);
        } else {
          await this._toggleInShopping(existing);
          toast.success(`«${existing.name}» ya existe: añadido a la compra`);
        }
      } else if (existing.checked) {
        toast.info(`«${existing.name}» ya está marcado`);
      } else {
        await this._handleToggleItem({ detail: { itemId: existing.id, checked: true } });
        toast.success(`«${existing.name}» ya existe: marcado`);
      }
      this._quickAddValue = '';
      this._duplicateWarnings = [];
      return;
    }

    try {
      const itemsRef = collection(db, 'users', this.userId, 'lists', this.listId, 'items');

      const itemData = {
        name,
        category: null,
        checked: false,
        createdAt: serverTimestamp(),
        createdBy: this.userId,
        itemType: isAgnostic ? 'general' : 'shopping'
      };

      if (!isAgnostic) {
        itemData.quantity = 1;
        itemData.unit = 'unidad';

        // Sincronizar con el catálogo de productos del grupo
        const groupId = getCurrentGroupId();
        if (groupId) {
          const productId = await this._syncWithProductCatalog(groupId, name, null, 'unidad');
          if (productId) {
            itemData.productId = productId;
          }
        }
      }

      const itemDocRef = await addDoc(itemsRef, itemData);

      // Actualizar contador de la lista
      const listRef = doc(db, 'users', this.userId, 'lists', this.listId);
      await updateDoc(listRef, {
        itemCount: increment(1),
        updatedAt: serverTimestamp()
      });

      // Autoclasificar en segundo plano (no bloquea la UI). Solo listas de compra.
      if (!isAgnostic) {
        this._autoClassifyItem(itemDocRef, name);
      }

      // En modo catálogo, el producto nuevo entra también en la compra activa.
      if (isCatalog) {
        try {
          await this._toggleInShopping({ id: itemDocRef.id, ...itemData });
        } catch (err) {
          console.error('Error añadiendo el nuevo producto a la compra:', err);
        }
      }

      this._quickAddValue = '';
      this._duplicateWarnings = [];
    } catch (error) {
      console.error('Error adding quick item:', error);
    }
  }

  /**
   * Asigna una categoría a un item recién creado, en segundo plano.
   * Reutiliza el catálogo del grupo o pide a la IA (gpt-5-nano) que lo clasifique.
   * No bloquea la interfaz: si falla, el item se queda como estaba.
   */
  async _autoClassifyItem(itemRef, name) {
    try {
      const groupId = getCurrentGroupId();
      if (!groupId || !Array.isArray(this._categories) || this._categories.length === 0) {
        return;
      }
      const { classifyProduct } = await import('/js/product-classifier.js');
      const categories = this._categories.map((c) => ({ id: c.id, name: c.name }));
      const result = await classifyProduct(groupId, name, categories);
      const category = result?.category;
      if (category && category !== 'otros') {
        await updateDoc(itemRef, { category });
      }
    } catch (error) {
      console.warn('Auto-clasificación de producto falló:', error);
    }
  }

  _handleTableClick(e) {
    // Manejar clicks en cabeceras ordenables
    const sortHeader = e.target.closest('th[data-sort]');
    if (sortHeader) {
      const column = sortHeader.dataset.sort;
      if (this._sortColumn === column) {
        this._sortDirection = this._sortDirection === 'asc' ? 'desc' : 'asc';
      } else {
        this._sortColumn = column;
        this._sortDirection = 'asc';
      }
      return;
    }

    // Manejar botones de acción (editar/eliminar)
    const actionBtn = e.target.closest('button[data-action]');
    if (actionBtn) {
      const action = actionBtn.dataset.action;
      const itemId = actionBtn.dataset.itemId;
      const item = this.items.find(i => i.id === itemId);
      if (!item) return;

      if (action === 'toggle-sublist') {
        const isExpanded = !!this._expandedItems[itemId];
        if (isExpanded) {
          const updated = { ...this._expandedItems };
          delete updated[itemId];
          this._expandedItems = updated;
        } else {
          this._expandedItems = { ...this._expandedItems, [itemId]: true };
        }
      } else if (action === 'edit') {
        this._handleEditItem({ detail: { item } });
      } else if (action === 'delete') {
        this._handleRemoveItem({ detail: { itemId } });
      }
      return;
    }

    // Si se hizo clic en la imagen del producto, mostrar lightbox
    const productImage = e.target.closest('.product-image-inline');
    if (productImage) {
      e.preventDefault();
      e.stopPropagation();
      this._showImageLightbox(productImage.src);
      return;
    }

    // Buscar la fila clickeada
    const row = e.target.closest('tr[data-item-id]');
    if (!row) return;

    const itemId = row.dataset.itemId;
    const item = this.items.find(i => i.id === itemId);
    if (!item) return;

    // En modo shopping, hacer toggle
    if (this.mode === 'shopping') {
      this._handleToggleItem({ detail: { itemId: item.id, checked: !item.checked } });
    }
  }

  _showImageLightbox(imageUrl) {
    this._lightboxImageUrl = imageUrl;
  }

  _hideImageLightbox() {
    this._lightboxImageUrl = null;
  }

  _renderTableView() {
    const isAgnostic = this.listType === 'agnostic';
    const isShoppingMode = this.mode === 'shopping';
    const isEditMode = this.mode === 'edit';
    const isCatalog = isShoppingMode && this._isRecurring;

    // Calcular número de columnas para colspan
    let colCount = 1; // Nombre siempre
    if (isShoppingMode && !isCatalog) colCount++;
    if (!isAgnostic) colCount++;
    if (!this.groupByCategory) colCount++; // Columna categoría solo sin agrupar
    if (isShoppingMode && this.members.length > 0) colCount++; // Columna asignar
    if (isEditMode) colCount++;

    // Obtener items ordenados
    const sortedItems = this._getSortedItems();

    return html`
      <table class="items-table" @click=${this._handleTableClick}>
        <thead>
          <tr>
            ${isShoppingMode && !isCatalog ? html`<th class="checkbox-cell"></th>` : ''}
            <th class="sortable ${this._sortColumn === 'name' ? 'sorted' : ''}" data-sort="name">
              Nombre ${this._sortColumn === 'name' ? (this._sortDirection === 'asc' ? '↑' : '↓') : ''}
            </th>
            ${!isAgnostic ? html`<th class="table-quantity">Cantidad</th>` : ''}
            ${!this.groupByCategory ? html`
              <th class="sortable ${this._sortColumn === 'category' ? 'sorted' : ''}" data-sort="category">
                Categoría ${this._sortColumn === 'category' ? (this._sortDirection === 'asc' ? '↑' : '↓') : ''}
              </th>
            ` : ''}
            ${isShoppingMode && this.members.length > 0 ? html`<th class="table-assign">Asignado</th>` : ''}
            ${isEditMode ? html`<th class="table-actions"></th>` : ''}
          </tr>
        </thead>
        <tbody>
          ${this.groupByCategory ? html`
            ${this._orderedGroupedItems.map(([category, items]) => {
              const cat = this._getCategoryById(category);
              const headerStyle = cat?.bgColor ? `background: ${cat.bgColor}; color: ${cat.textColor || '#fff'}` : '';
              const isCollapsed = this._collapsedCategories[category];
              return html`
                ${category !== 'todos' ? html`
                  <tr
                    class="category-row ${isCollapsed ? 'collapsed' : ''}"
                    data-category="${category}"
                    @click=${(e) => this._handleTableCategoryClick(e, category)}
                    draggable="true"
                    @dragstart=${(e) => this._handleCategoryDragStart(e, category)}
                    @dragend=${this._handleCategoryDragEnd}
                    @dragover=${(e) => this._handleCategoryDragOver(e, category)}
                    @dragleave=${this._handleCategoryDragLeave}
                    @drop=${(e) => this._handleCategoryDrop(e, category)}
                  >
                    <td colspan="${colCount}" style="${headerStyle}">
                      <span class="category-chevron-table">${isCollapsed ? '▶' : '▼'}</span>
                      <span>${cat?.icon || '📦'}</span>
                      <span>${cat?.name || category}</span>
                      <span class="category-count">(${items.length})</span>
                    </td>
                  </tr>
                ` : ''}
                ${!isCollapsed ? items.map(item => this._renderTableRow(item, isShoppingMode, isAgnostic, isEditMode, false, colCount)) : ''}
              `;
            })}
          ` : html`
            ${sortedItems.map(item => this._renderTableRow(item, isShoppingMode, isAgnostic, isEditMode, true, colCount))}
          `}
        </tbody>
      </table>
    `;
  }

  _renderTableRow(item, isShoppingMode, isAgnostic, isEditMode, showCategory, colCount) {
    const cat = this._getCategoryById(this._getItemCategory(item));
    const inShopping = this._shoppingItemIds.has(item.id);
    const isCatalog = isShoppingMode && this._isRecurring;
    const isChecklist = item.isChecklist && item.checklist && item.checklist.length > 0;
    const isExpanded = !!this._expandedItems[item.id];
    const progress = isChecklist
      ? `${item.checklist.filter(i => i.checked).length}/${item.checklist.length}`
      : '';
    const imageUrl = this._getProductImageUrl(item);
    return html`
      <tr
        class="${item.checked && isShoppingMode && !isCatalog ? 'checked' : ''} ${item.notFound && isShoppingMode && !isCatalog ? 'not-found' : ''} ${isCatalog && inShopping ? 'in-shopping' : ''} ${isShoppingMode && !isCatalog ? 'clickable' : ''}"
        data-item-id="${item.id}"
      >
        ${isShoppingMode && !isCatalog ? html`
          <td class="checkbox-cell">
            <div class="table-checkbox ${item.checked ? 'checked' : ''}">
              ${item.checked ? '✓' : ''}
            </div>
          </td>
        ` : ''}
        <td>
          ${isChecklist ? html`
            <button
              class="sublist-toggle"
              data-action="toggle-sublist"
              data-item-id="${item.id}"
              aria-expanded="${isExpanded}"
              title="Mostrar sublista"
            >
              ${isExpanded ? '▾' : '▸'}
            </button>
          ` : ''}
          ${imageUrl ? html`<img class="product-image-inline" src="${imageUrl}" alt="">` : ''}
          ${item.name}
          ${isChecklist ? html`<span class="sublist-item-qty">(${progress})</span>` : ''}
          ${isShoppingMode && !isCatalog ? html`
            <button
              class="table-notfound-btn ${item.notFound ? 'active' : ''}"
              @click=${(e) => { e.stopPropagation(); this._handleItemNotFound({ detail: { itemId: item.id, notFound: !item.notFound } }); }}
              title="${item.notFound ? 'Quitar «no encontrado»' : 'Marcar como no encontrado (no lo compro esta vez)'}"
            >${item.notFound ? '🚫' : '🔎'}</button>
          ` : ''}
          ${isCatalog && !isChecklist ? html`
            <button
              class="table-cart-btn ${inShopping ? 'active' : ''}"
              @click=${(e) => { e.stopPropagation(); this._toggleInShopping(item); }}
              title="${inShopping ? 'Quitar de la compra' : 'Añadir a la compra'}"
            >${inShopping ? '−' : '+'}</button>
          ` : ''}
        </td>
        ${!isAgnostic ? html`
          <td class="table-quantity">
            ${item.isChecklist ? '—' : `${item.quantity} ${item.unit}`}
          </td>
        ` : ''}
        ${showCategory ? html`
          <td>
            ${cat ? html`<span>${cat.icon || ''} ${cat.name}</span>` : '—'}
          </td>
        ` : ''}
        ${isShoppingMode && this.members.length > 0 ? html`
          <td class="table-assign">
            <select
              class="assign-select"
              @change=${(e) => {
                e.stopPropagation();
                this._handleAssignItem({
                  detail: { itemId: item.id, assignedTo: e.target.value || null }
                });
              }}
              @click=${(e) => e.stopPropagation()}
            >
              <option value="" .selected=${!item.assignedTo}>—</option>
              ${this.members.map(m => html`
                <option value="${m.id}" .selected=${item.assignedTo === m.id}>
                  ${m.shortName || m.displayName?.split(' ')[0] || m.email}
                </option>
              `)}
            </select>
          </td>
        ` : ''}
        ${isEditMode ? html`
          <td class="table-actions">
            <button data-action="edit" data-item-id="${item.id}" title="Editar">✏️</button>
            <button data-action="delete" data-item-id="${item.id}" class="danger" title="Eliminar">🗑️</button>
          </td>
        ` : ''}
      </tr>
      ${isChecklist && isExpanded ? html`
        <tr class="sublist-row">
          <td colspan="${colCount}">
            <div class="sublist-items">
              ${item.checklist.map((checkItem, index) => html`
                <div class="sublist-item">
                  <button
                    class="sublist-check ${checkItem.checked ? 'checked' : ''}"
                    @click=${() => this._handleChecklistToggle({
                      detail: {
                        itemId: item.id,
                        checklistIndex: index,
                        checked: !checkItem.checked
                      }
                    })}
                    title="Marcar subelemento"
                  >
                    ${checkItem.checked ? '✓' : ''}
                  </button>
                  <span>${checkItem.text}</span>
                  ${this.listType === 'shopping' ? html`
                    <span class="sublist-item-qty">${checkItem.quantity ?? 1} ${checkItem.unit || 'unidad'}</span>
                  ` : ''}
                </div>
              `)}
            </div>
          </td>
        </tr>
      ` : ''}
    `;
  }

  _getSortedItems() {
    const items = [...this._filteredItems];
    if (!this._sortColumn) return items;

    return items.sort((a, b) => {
      let valA, valB;
      if (this._sortColumn === 'name') {
        valA = (a.name || '').toLowerCase();
        valB = (b.name || '').toLowerCase();
      } else if (this._sortColumn === 'category') {
        const catAId = this._getItemCategory(a);
        const catBId = this._getItemCategory(b);
        const catA = this._getCategoryById(catAId);
        const catB = this._getCategoryById(catBId);
        valA = (catA?.name || catAId || 'zzz').toLowerCase();
        valB = (catB?.name || catBId || 'zzz').toLowerCase();
      }

      if (valA < valB) return this._sortDirection === 'asc' ? -1 : 1;
      if (valA > valB) return this._sortDirection === 'asc' ? 1 : -1;
      return 0;
    });
  }

  // ============================================
  // COMPRA DE HOY (sublista)
  // ============================================

  get _shoppingItemIds() {
    return new Set((this._shoppingItems || []).map(i => i.id));
  }

  // Suscribe a los items de la compra ACTIVA (según el puntero activeShoppingId
  // de la lista). Mantiene _shoppingItems al día para pintar los +/- del catálogo
  // y la vista de compra. Se re-dispara cuando cambia activeShoppingId (nueva
  // compra, otro miembro). Si no hay compra activa, deja la lista vacía.
  _resubscribeActiveShopping() {
    if (this._shoppingUnsub) { this._shoppingUnsub(); this._shoppingUnsub = null; }
    this._shoppingItems = [];
    this._shoppingId = this._activeShoppingId;
    if (this.listType === 'agnostic') return;
    if (!this.userId || !this.listId || !this._activeShoppingId) return;
    this._shoppingUnsub = subscribeToShoppingItems(
      this.userId, this.listId, this._activeShoppingId,
      (items) => { this._shoppingItems = items; this._shoppingLoading = false; }
    );
  }

  // Activa/desactiva el modo recurrente (catálogo + compras) de la lista.
  async _toggleRecurring() {
    if (!this.userId || !this.listId) return;
    if (this._isRecurring) {
      const { modal } = await import('/js/modal.js');
      const ok = await modal.confirm({
        title: 'Desactivar compras recurrentes',
        message: 'La lista vuelve a funcionar con marcas de comprado. No se borra el historial de compras ni la compra activa; puedes reactivarlo cuando quieras.',
        confirmText: 'Desactivar',
        cancelText: 'Cancelar'
      });
      if (!ok) return;
    }
    try {
      await updateList(this.listId, { isRecurring: !this._isRecurring });
    } catch (error) {
      console.error('Error cambiando el modo recurrente:', error);
      const { toast } = await import('/js/toast.js');
      toast.error('No se pudo cambiar el modo de la lista');
    }
  }

  async _openShopping() {
    if (!this.userId || !this.listId) return;
    this._shoppingView = true;
    // Asegurar que hay una compra activa (crea una vacía la primera vez).
    try {
      const uid = getCurrentUser()?.uid || null;
      await ensureActiveShopping(this.userId, this.listId, this._listName, uid);
    } catch (error) {
      console.error('Error abriendo la compra:', error);
    }
  }

  _closeShopping() {
    this._shoppingView = false;
  }

  // Añade o quita un producto del catálogo a la compra activa (botón +/-).
  async _toggleInShopping(item) {
    if (!this.userId || !this.listId || !item?.id) return;
    try {
      if (this._shoppingItemIds.has(item.id)) {
        const shoppingId = this._activeShoppingId;
        if (shoppingId) await removeProductFromShopping(this.userId, this.listId, shoppingId, item.id);
      } else {
        const uid = getCurrentUser()?.uid || null;
        const shoppingId = await ensureActiveShopping(this.userId, this.listId, this._listName, uid);
        await addProductToShopping(this.userId, this.listId, shoppingId, item);
      }
    } catch (error) {
      console.error('Error actualizando la compra:', error);
    }
  }

  // Archiva la compra activa al historial y arranca una nueva vacía.
  async _startNewShopping() {
    if (!this.userId || !this.listId) return;
    const { modal } = await import('/js/modal.js');
    const count = this._shoppingItems.length;
    const ok = await modal.confirm({
      title: 'Nueva compra',
      message: count > 0
        ? `La compra actual (${count} productos) pasa al historial y empiezas una nueva vacía.`
        : 'Empiezas una compra nueva vacía.',
      confirmText: 'Nueva compra',
      cancelText: 'Cancelar'
    });
    if (!ok) return;
    try {
      const uid = getCurrentUser()?.uid || null;
      await startNewShopping(this.userId, this.listId, this._listName, uid);
      const { toast } = await import('/js/toast.js');
      toast.success('Nueva compra iniciada');
    } catch (error) {
      console.error('Error iniciando nueva compra:', error);
      const { toast } = await import('/js/toast.js');
      toast.error('No se pudo iniciar la nueva compra');
    }
  }

  // Edita cantidad/unidad de un producto de la compra activa.
  async _updateShoppingItemQty(itemId, quantity, unit) {
    if (!this._activeShoppingId) return;
    try {
      await updateShoppingItem(this.userId, this.listId, this._activeShoppingId, itemId, { quantity, unit });
    } catch (error) {
      console.error('Error editando cantidad de la compra:', error);
    }
  }

  async _setShoppingStatus(itemId, status) {
    if (!this._shoppingId) return;
    try {
      await setShoppingItemStatus(this.userId, this.listId, this._shoppingId, itemId, status);
    } catch (error) {
      console.error('Error cambiando estado de la compra:', error);
    }
  }

  async _removeFromShopping(itemId) {
    if (!this._shoppingId) return;
    try {
      await removeProductFromShopping(this.userId, this.listId, this._shoppingId, itemId);
    } catch (error) {
      console.error('Error quitando de la compra:', error);
    }
  }

  _renderShoppingView() {
    const items = this._shoppingItems || [];
    const counts = computeShoppingCounts(items);
    const visibleItems = items.filter((it) =>
      (it.status === 'bought') ? this._shoppingShowBought : this._shoppingShowPending);
    return html`
      <div class="shopping-view">
        <div class="shopping-header">
          <button class="control-btn" @click=${this._closeShopping}>← Catálogo</button>
          <span class="shopping-title">🛒 Compra</span>
        </div>
        <div class="shopping-summary">
          ${counts.total} productos · ${counts.bought} comprados${counts.notFound ? ` · ${counts.notFound} no había` : ''}
        </div>
        ${items.length > 0 ? html`
          <div class="shopping-filters">
            <button class="control-btn ${this._shoppingShowPending ? 'active' : ''}"
              @click=${() => this._shoppingShowPending = !this._shoppingShowPending}
              title="Mostrar u ocultar lo que falta por comprar">○ Pendientes</button>
            <button class="control-btn ${this._shoppingShowBought ? 'active' : ''}"
              @click=${() => this._shoppingShowBought = !this._shoppingShowBought}
              title="Mostrar u ocultar lo ya comprado">✓ Comprados</button>
          </div>
        ` : ''}
        <div class="shopping-actions">
          <button class="control-btn control-btn-action" @click=${this._startNewShopping}>
            🆕 Nueva compra
          </button>
          <button class="control-btn" @click=${this._openHistory}>
            📅 Historial
          </button>
        </div>
        ${this._shoppingLoading ? html`<div class="loading">Cargando…</div>`
          : items.length === 0 ? html`
            <div class="empty-state">
              <p>La compra está vacía.</p>
              <p>Vuelve al catálogo y añade productos con el botón +.</p>
            </div>`
          : visibleItems.length === 0 ? html`
            <div class="empty-state">
              <p>Nada que mostrar con los filtros actuales.</p>
            </div>`
          : html`
            <div class="shopping-items">
              ${visibleItems.map(item => html`
                <div class="shopping-item status-${item.status || 'pending'}">
                  <span class="shopping-item-name">${item.name}</span>
                  <div class="shopping-item-qty-edit">
                    <input class="qty-input" type="number" min="0" step="0.1" inputmode="decimal"
                      .value=${String(item.quantity ?? 1)}
                      @change=${(e) => this._updateShoppingItemQty(item.id, e.target.value, item.unit)}
                      title="Cantidad">
                    <input class="unit-input" type="text"
                      .value=${item.unit || 'unidad'}
                      @change=${(e) => this._updateShoppingItemQty(item.id, item.quantity, e.target.value)}
                      title="Unidad">
                  </div>
                  <div class="shopping-item-actions">
                    <button class="s-btn s-btn-bought ${item.status === 'bought' ? 'active' : ''}" title="Comprado"
                      @click=${() => this._setShoppingStatus(item.id, item.status === 'bought' ? 'pending' : 'bought')}>✓</button>
                    <button class="s-btn s-btn-notfound ${item.status === 'not_found' ? 'active' : ''}" title="No había"
                      @click=${() => this._setShoppingStatus(item.id, item.status === 'not_found' ? 'pending' : 'not_found')}>🚫</button>
                    <button class="s-btn danger" title="Quitar de la compra"
                      @click=${() => this._removeFromShopping(item.id)}>✕</button>
                  </div>
                </div>
              `)}
            </div>`}
      </div>
    `;
  }

  // ============================================
  // HISTORIAL DE COMPRAS (lectura)
  // ============================================

  async _openHistory() {
    if (!this.userId || !this.listId) return;
    this._historyView = true;
    this._historyDetail = null;
    this._historyDetailItems = [];
    this._historyLoading = true;
    try {
      const all = await getShoppings(this.userId, this.listId);
      this._history = partitionShoppings(all);
    } catch (error) {
      console.error('Error cargando el historial:', error);
      this._history = { active: null, history: [] };
    }
    this._historyLoading = false;
  }

  _closeHistory() {
    this._historyView = false;
    this._historyDetail = null;
    this._historyDetailItems = [];
  }

  async _openHistoryDetail(shopping) {
    this._historyDetail = shopping;
    this._historyDetailItems = [];
    this._historyLoading = true;
    try {
      this._historyDetailItems = await getShoppingItems(this.userId, this.listId, shopping.id);
    } catch (error) {
      console.error('Error cargando la compra del historial:', error);
    }
    this._historyLoading = false;
  }

  _closeHistoryDetail() {
    this._historyDetail = null;
    this._historyDetailItems = [];
  }

  _renderHistoryView() {
    // Detalle de una compra concreta (solo lectura)
    if (this._historyDetail) {
      const items = this._historyDetailItems || [];
      const counts = computeShoppingCounts(items);
      return html`
        <div class="shopping-view">
          <div class="shopping-header">
            <button class="control-btn" @click=${this._closeHistoryDetail}>← Historial</button>
            <span class="shopping-title">🧾 ${this._historyDetail.name || 'Compra'}</span>
          </div>
          <div class="shopping-summary">
            ${counts.total} productos · ${counts.bought} comprados${counts.notFound ? ` · ${counts.notFound} no había` : ''}
          </div>
          ${this._historyLoading ? html`<div class="loading">Cargando…</div>`
            : items.length === 0 ? html`<div class="empty-state"><p>Esta compra no tiene productos.</p></div>`
            : html`
              <div class="shopping-items">
                ${items.map(item => html`
                  <div class="shopping-item status-${item.status || 'pending'}">
                    <span class="history-status" title="${item.status === 'bought' ? 'Comprado' : item.status === 'not_found' ? 'No había' : 'Pendiente'}">
                      ${item.status === 'bought' ? '✓' : item.status === 'not_found' ? '🚫' : '○'}
                    </span>
                    <span class="shopping-item-name">${item.name}</span>
                    <span class="shopping-item-qty">${item.quantity} ${item.unit}</span>
                  </div>
                `)}
              </div>`}
        </div>
      `;
    }

    // Lista del historial (compra activa + anteriores)
    const active = this._history?.active || null;
    const history = this._history?.history || [];
    return html`
      <div class="shopping-view">
        <div class="shopping-header">
          <button class="control-btn" @click=${this._closeHistory}>← Catálogo</button>
          <span class="shopping-title">📅 Historial de compras</span>
        </div>
        ${this._historyLoading ? html`<div class="loading">Cargando…</div>` : html`
          ${active ? html`
            <div class="history-section">Compra actual</div>
            <button class="history-row is-active" @click=${() => this._openHistoryDetail(active)}>
              <span class="history-row-name">🛒 ${active.name || 'Compra'}</span>
              <span class="history-row-badge">activa</span>
            </button>
          ` : ''}
          ${history.length > 0 ? html`
            <div class="history-section">Anteriores</div>
            ${history.map(s => html`
              <button class="history-row" @click=${() => this._openHistoryDetail(s)}>
                <span class="history-row-name">🧾 ${s.name || 'Compra'}</span>
              </button>
            `)}
          ` : (active ? '' : html`<div class="empty-state"><p>Todavía no hay compras registradas.</p></div>`)}
        `}
      </div>
    `;
  }

  render() {
    if (this.loading) {
      return html`<div class="loading">Cargando items...</div>`;
    }

    // Historial de compras (lectura)
    if (this._historyView) {
      return this._renderHistoryView();
    }

    // Vista aislada de la "compra de hoy"
    if (this._shoppingView) {
      return this._renderShoppingView();
    }

    if (this.loadError) {
      return html`
        <div class="load-error">
          <p>${this.loadError}</p>
          <button class="retry-btn" @click=${() => {
            this.loading = true;
            this.loadError = null;
            this._subscribedPath = null;
            this._setupSubscriptions();
          }}>Reintentar</button>
        </div>
      `;
    }

    const isAgnostic = this.listType === 'agnostic';

    return html`
      <!-- Mode Toggle -->
      <div class="mode-toggle">
        <button
          class="mode-btn ${this.mode === 'shopping' ? 'active' : ''}"
          @click=${() => this._setMode('shopping')}
        >
          ${isAgnostic ? '✅ Usar' : (this._isRecurring ? '📋 Catálogo' : '🛒 Comprar')}
        </button>
        ${!this.readonly ? html`
          <button
            class="mode-btn ${this.mode === 'edit' ? 'active' : ''}"
            @click=${() => this._setMode('edit')}
          >
            ✏️ Editar
          </button>
        ` : ''}
        ${!isAgnostic && this._isRecurring ? html`
          <button class="mode-btn shopping-open-btn" @click=${this._openShopping}>
            🛒 Compra${this._shoppingItems.length ? ` (${this._shoppingItems.length})` : ''}
          </button>
        ` : ''}
      </div>
      ${!isAgnostic && !this.readonly ? html`
        <button
          class="recurring-toggle ${this._isRecurring ? 'active' : ''}"
          @click=${this._toggleRecurring}
          title="${this._isRecurring ? 'Desactivar compras recurrentes' : 'Convertir en lista recurrente (catálogo + compras)'}"
        >
          ${this._isRecurring ? '🔁 Compras recurrentes activadas' : '🔁 Activar compras recurrentes'}
        </button>
      ` : ''}

      <!-- Quick add in shopping mode (solo si no es readonly) -->
      ${this.mode === 'shopping' && !this.readonly ? html`
        <div class="quick-add-section">
          <form class="quick-add-form" @submit=${this._handleQuickAdd}>
            <input
              type="text"
              class="quick-add-input"
              placeholder="${isAgnostic ? 'Buscar o añadir item…' : 'Buscar o añadir producto…'}"
              .value=${this._quickAddValue || ''}
              @input=${this._handleQuickAddInput}
            />
            <button type="submit" class="quick-add-btn" ?disabled=${!this._quickAddValue?.trim()}>
              +
            </button>
          </form>
          ${this._duplicateWarnings.length > 0 ? html`
            <div class="quick-match">
              <div class="quick-match-title">
                ${(this._isRecurring && !isAgnostic)
                  ? 'Ya existe · toca para añadir/quitar de la compra:'
                  : 'Ya en la lista · toca para marcar/desmarcar:'}
              </div>
              <div class="quick-match-items">
                ${this._duplicateWarnings.map((warn) => {
                  // Resolver el estado actual desde la lista viva (para reflejar el cambio al instante).
                  const item = this.items.find((i) => i.id === warn.id) || warn;
                  if (this._isRecurring && !isAgnostic) {
                    const inShopping = this._shoppingItemIds.has(item.id);
                    return html`
                      <button
                        type="button"
                        class="quick-match-item ${inShopping ? 'is-checked' : ''}"
                        @click=${() => this._toggleInShopping(item)}
                      >
                        <span class="quick-match-box">${inShopping ? '−' : '+'}</span>
                        <span class="quick-match-name">${item.name}</span>
                      </button>
                    `;
                  }
                  return html`
                    <button
                      type="button"
                      class="quick-match-item ${item.checked ? 'is-checked' : ''}"
                      @click=${() => this._handleToggleItem({ detail: { itemId: item.id, checked: !item.checked } })}
                    >
                      <span class="quick-match-box">${item.checked ? '☑' : '☐'}</span>
                      <span class="quick-match-name">${item.name}</span>
                    </button>
                  `;
                })}
              </div>
            </div>
          ` : ''}
        </div>
      ` : ''}

      <!-- Ticket Scanner (only for shopping lists, not readonly) -->
      ${!isAgnostic && !this.readonly ? html`
        <hc-ticket-scanner
          list-id="${this.listId}"
          user-id="${this.userId}"
          .listItems=${this.items}
          .assignedTo=${this.filterByAssignee || null}
          button-hidden
          @ticket-applied=${this._handleTicketApplied}
        ></hc-ticket-scanner>

        <hc-cost-split
          list-id="${this.listId}"
          .items=${this.items}
          .members=${this.members}
          .splitConfig=${this.splitConfig}
          @save-split-config=${this._handleSaveSplitConfig}
        ></hc-cost-split>
      ` : ''}

      <!-- Progress (solo en modo comprar y NO recurrente: en catálogo el contador vive en la compra) -->
      ${this.mode === 'shopping' && !this._isRecurring ? html`
        <div class="progress-text">
          ${this._checkedCount} de ${this.items.length} items (${this._progress}%)
        </div>
        <div class="progress-bar">
          <div class="progress-fill" style="width: ${this._progress}%"></div>
        </div>
      ` : ''}

      <div class="list-controls">
        <div class="view-toggle">
          <button
            class="view-toggle-btn ${this.viewMode === 'table' ? 'active' : ''}"
            @click=${() => this.viewMode = 'table'}
            title="Vista tabla"
          >☰</button>
          <button
            class="view-toggle-btn ${this.viewMode === 'list' ? 'active' : ''}"
            @click=${() => this.viewMode = 'list'}
            title="Vista lista"
          >▤</button>
        </div>
        ${this.groupByCategory ? html`
          <button
            class="control-btn control-btn-small"
            @click=${this._toggleAllCategories}
            title="${this._allCategoriesCollapsed ? 'Expandir todas' : 'Colapsar todas'}"
          >${this._allCategoriesCollapsed ? '⊞' : '⊟'}</button>
        ` : ''}
        <button
          class="control-btn ${this.groupByCategory ? 'active' : ''}"
          @click=${() => this.groupByCategory = !this.groupByCategory}
        >
          📁 Agrupar
        </button>
        ${this.mode === 'shopping' ? html`
          ${!this._isRecurring ? html`
            <button
              class="control-btn ${this.showUnchecked ? 'active' : ''}"
              @click=${() => this.showUnchecked = !this.showUnchecked}
              title="Mostrar u ocultar los productos sin marcar"
            >
              ○ Sin marcar
            </button>
            <button
              class="control-btn ${this.showChecked ? 'active' : ''}"
              @click=${() => this.showChecked = !this.showChecked}
              title="Mostrar u ocultar los productos marcados"
            >
              ✓ Marcados
            </button>
            ${this.items.length > 0 ? html`
              <button
                class="control-btn control-btn-action"
                @click=${this._toggleAllItems}
                title="${this._checkedCount === this.items.length ? 'Desmarcar toda la lista' : 'Marcar toda la lista'}"
              >
                ${this._checkedCount === this.items.length ? '↺ Desmarcar todos' : '✓ Marcar todos'}
              </button>
            ` : ''}
          ` : ''}
          ${this.members.length > 0 ? html`
            <select
              class="filter-select"
              .value=${this.filterByAssignee}
              @change=${this._handleFilterChange}
            >
              <option value="">👤 Todos</option>
              <option value="unassigned">Sin asignar</option>
              ${this.members.map(member => html`
                <option value="${member.id}">
                  ${member.shortName || member.displayName?.split(' ')[0] || member.email}
                </option>
              `)}
            </select>
          ` : ''}
        ` : ''}
      </div>

      <!-- Add item form (only in edit mode) -->
      ${this.mode === 'edit' ? html`
        <div class="add-item-section">
        <form class="add-item-form" @submit=${this._handleAddItem}>
          <div class="input-group">
            <label>${isAgnostic ? 'Item' : 'Producto'}</label>
            <input
              type="text"
              class="add-item-input"
              placeholder="${isAgnostic ? 'Añadir item...' : 'Buscar o añadir producto...'}"
              .value=${this.newItemName}
              @input=${this._handleInputChange}
              @keydown=${this._handleKeyDown}
              @blur=${this._handleInputBlur}
              @focus=${this._handleInputFocus}
              autocomplete="off"
            />
            ${!isAgnostic && this.showSuggestions && this.suggestions.length > 0 ? html`
              <div class="suggestions-dropdown">
                ${this.suggestions.map((product, index) => {
                  const cat = this._getCategoryById(product.category);
                  return html`
                    <div
                      class="suggestion-item ${index === this.selectedSuggestionIndex ? 'selected' : ''}"
                      @mousedown=${() => this._selectSuggestion(product)}
                    >
                      <span class="suggestion-icon">${cat?.icon || '📦'}</span>
                      <span class="suggestion-name">${product.name}</span>
                      <span class="suggestion-category">${cat?.name || ''}</span>
                    </div>
                  `;
                })}
              </div>
            ` : ''}
            ${this._duplicateWarnings.length > 0 ? html`
              <div class="duplicate-warning" style="position: absolute; top: 100%; left: 0; right: 0; z-index: 50;">
                <div class="duplicate-warning-title">⚠️ Ya existe en la lista:</div>
                <div class="duplicate-warning-items">
                  ${this._duplicateWarnings.map(item => html`
                    <span class="duplicate-warning-item">${item.name}</span>
                  `)}
                </div>
              </div>
            ` : ''}
          </div>
          <!-- Selector de categoría -->
          <div class="category-select">
            <label>Categoría</label>
            <select .value=${this.newItemCategory} @change=${this._handleCategoryChange}>
              <option value="">Sin categoría</option>
              ${this._categories.map(cat => html`
                <option value="${cat.id}">
                  ${cat.icon ? `${cat.icon} ` : ''}${cat.name}
                </option>
              `)}
              <option value="__new__">+ Nueva categoría</option>
            </select>
          </div>
          ${isAgnostic ? html`
            <!-- Campos para listas agnósticas -->
            <div class="priority-select">
              <label>Prioridad</label>
              <select .value=${this.newItemPriority} @change=${this._handlePriorityChange}>
                <option value="">Sin prioridad</option>
                ${PRIORITIES.map(p => html`
                  <option value="${p.id}">${p.icon} ${p.name}</option>
                `)}
              </select>
            </div>
          ` : html`
            <!-- Campos para listas de compra -->
            ${this.newItemIsChecklist ? '' : html`
              <div class="quantity-input">
                <label>Cant.</label>
                <input
                  type="number"
                  min="1"
                  .value=${this.newItemQuantity}
                  @input=${this._handleQuantityChange}
                />
              </div>
              <div class="unit-select">
                <label>Unidad</label>
                <select .value=${this.newItemUnit} @change=${this._handleUnitChange}>
                  ${UNITS.map(unit => html`
                    <option value="${unit.id}" ?selected=${unit.id === this.newItemUnit}>
                      ${unit.name}
                    </option>
                  `)}
                </select>
              </div>
            `}
          `}
          <div class="checklist-option">
            <input
              type="checkbox"
              id="is-checklist"
              .checked=${this.newItemIsChecklist}
              @change=${this._handleIsChecklistChange}
            />
            <label for="is-checklist">Es sublista</label>
          </div>
          <button type="submit" class="add-btn" ?disabled=${!this.newItemName.trim() || (this.newItemIsChecklist && this.newChecklistItems.length === 0)}>
            + Añadir
          </button>
        </form>
        ${this.newItemIsChecklist ? html`
          <div class="checklist-builder">
            <div class="checklist-builder-title">Subelementos de "${this.newItemName || 'sublista'}"</div>
            ${this.newChecklistItems.length > 0 ? html`
              <div class="checklist-builder-items">
                ${this.newChecklistItems.map((item, index) => html`
                  <div class="checklist-builder-item">
                    <span>☐ ${item.text}${this.listType === 'shopping' ? ` · ${item.quantity ?? 1} ${item.unit || 'unidad'}` : ''}</span>
                    <button type="button" @click=${() => this._handleRemoveChecklistBuilderItem(index)} title="Eliminar">✕</button>
                  </div>
                `)}
              </div>
            ` : ''}
            <div class="checklist-builder-add">
              <input
                type="text"
                class="checklist-builder-text"
                placeholder="Añadir subelemento..."
                .value=${this.newChecklistItemText}
                @input=${this._handleNewChecklistItemTextChange}
                @keydown=${this._handleChecklistBuilderKeydown}
              />
              ${this.listType === 'shopping' ? html`
                <input
                  type="number"
                  min="1"
                  class="checklist-builder-qty"
                  .value=${this.newChecklistItemQuantity}
                  @input=${(e) => this.newChecklistItemQuantity = parseInt(e.target.value) || 1}
                />
                <select
                  class="checklist-builder-unit"
                  .value=${this.newChecklistItemUnit}
                  @change=${(e) => this.newChecklistItemUnit = e.target.value}
                >
                  ${UNITS.map(unit => html`
                    <option value="${unit.id}">${unit.name}</option>
                  `)}
                </select>
              ` : ''}
              <button type="button" @click=${this._handleAddChecklistBuilderItem}>+ Añadir</button>
            </div>
          </div>
        ` : ''}
        ${this._showNewCategoryForm ? html`
          <div class="new-category-form">
            <div class="new-category-form-title">Nueva categoría</div>
            <div class="new-category-form-row">
              <input
                type="text"
                placeholder="Nombre de la categoría"
                .value=${this._newCategoryName}
                @input=${this._handleNewCategoryNameChange}
              />
              ${this.listType === 'shopping' ? html`
                <input
                  type="text"
                  placeholder="📦"
                  .value=${this._newCategoryIcon}
                  @input=${this._handleNewCategoryIconChange}
                  style="width: 50px; text-align: center;"
                  maxlength="4"
                />
              ` : ''}
            </div>
            <div class="new-category-form-row">
              <div class="color-picker">
                ${CATEGORY_COLORS.map(color => html`
                  <button
                    type="button"
                    class="color-option ${this._newCategoryBgColor === color.bgColor ? 'selected' : ''}"
                    style="background: ${color.bgColor}"
                    @click=${() => this._selectCategoryColor(color)}
                    title=${color.name}
                  ></button>
                `)}
              </div>
            </div>
            <div class="new-category-form-actions">
              <button type="button" class="btn-cancel-category" @click=${this._closeNewCategoryForm}>
                Cancelar
              </button>
              <button type="button" class="btn-create-category" @click=${this._handleCreateCategory}>
                Crear
              </button>
            </div>
          </div>
        ` : ''}
        </div>
      ` : ''}

      ${this.items.length === 0 ? html`
        <div class="empty-state">
          <div class="empty-state-icon">${this.mode === 'edit' ? '📝' : (isAgnostic ? '✅' : '🛒')}</div>
          <p>${this.mode === 'edit' ? (isAgnostic ? '¡Añade items a la lista!' : '¡Añade productos a la lista!') : 'La lista está vacía.'}</p>
        </div>
      ` : this.viewMode === 'table' ? html`
        ${this._renderTableView()}
      ` : html`
        ${this._orderedGroupedItems.map(([category, items]) => {
          const cat = this._getCategoryById(category);
          const headerStyle = cat?.bgColor ? `background: ${cat.bgColor}; color: ${cat.textColor || '#fff'}` : '';
          const isCollapsed = this._collapsedCategories[category];
          const showHeader = this.groupByCategory && category !== 'todos';

          // Si hay header, usar details/summary; si no, solo div
          return showHeader ? html`
          <details
            class="category-group"
            data-category="${category}"
            ?open=${!isCollapsed}
            @dragover=${(e) => this._handleCategoryDragOver(e, category)}
            @dragleave=${this._handleCategoryDragLeave}
            @drop=${(e) => this._handleCategoryDrop(e, category)}
            @toggle=${(e) => {
              // Solo guardar si el usuario interactúa (no al renderizar)
              if (e.target.open !== !isCollapsed) {
                this._collapsedCategories = {
                  ...this._collapsedCategories,
                  [category]: !e.target.open
                };
                this._savePreferences();
              }
            }}
          >
            <summary class="category-header" style="${headerStyle}">
              <span
                class="drag-handle"
                draggable="true"
                title="Arrastrar para reordenar"
                @dragstart=${(e) => this._handleCategoryDragStart(e, category)}
                @dragend=${this._handleCategoryDragEnd}
                @click=${(e) => e.preventDefault()}
              >⋮⋮</span>
              <span class="category-icon">${cat?.icon || '📦'}</span>
              <span class="category-name">${cat?.name || category}</span>
              <span class="category-count">${items.length}</span>
              <span class="category-chevron"></span>
            </summary>
            <div class="items-list">
              ${items.map(item => html`
                <hc-list-item
                  .item=${this._withProductImage(item)}
                  .members=${this.members}
                  .mode=${this.mode}
                  .listType=${this.listType}
                  .card=${true}
                  @toggle=${this._handleToggleItem}
                  @notfound=${this._handleItemNotFound}
                  @remove=${this._handleRemoveItem}
                  @assign=${this._handleAssignItem}
                  @edit=${this._handleEditItem}
                  @checklist-toggle=${this._handleChecklistToggle}
                  @checklist-add=${this._handleChecklistAdd}
                  @checklist-remove=${this._handleChecklistRemove}
                  @checklist-update=${this._handleChecklistUpdate}
                ></hc-list-item>
              `)}
            </div>
          </details>
        ` : html`
          <div class="category-group">
            <div class="items-list">
              ${items.map(item => html`
                <hc-list-item
                  .item=${this._withProductImage(item)}
                  .members=${this.members}
                  .mode=${this.mode}
                  .listType=${this.listType}
                  .card=${true}
                  @toggle=${this._handleToggleItem}
                  @notfound=${this._handleItemNotFound}
                  @remove=${this._handleRemoveItem}
                  @assign=${this._handleAssignItem}
                  @edit=${this._handleEditItem}
                  @checklist-toggle=${this._handleChecklistToggle}
                  @checklist-add=${this._handleChecklistAdd}
                  @checklist-remove=${this._handleChecklistRemove}
                  @checklist-update=${this._handleChecklistUpdate}
                ></hc-list-item>
              `)}
            </div>
          </div>
        `})}
      `}

      <!-- Modal de edición -->
      ${this.editingItem ? html`
        <div class="edit-modal-overlay" @click=${this._handleCancelEdit}>
          <div class="edit-modal" @click=${(e) => e.stopPropagation()}>
            <h3>Editar item</h3>
            <form @submit=${this._handleSaveEdit}>
              <div class="form-group">
                <label>Nombre</label>
                <input
                  type="text"
                  .value=${this.editItemName}
                  @input=${(e) => this.editItemName = e.target.value}
                  required
                />
              </div>
              <!-- Selector de categoría en edición -->
              <div class="form-group">
                <label>Categoría</label>
                <select
                  .value=${this.editItemCategory}
                  @change=${this._handleEditCategoryChange}
                >
                  <option value="">Sin categoría</option>
                  ${this._categories.map(cat => html`
                    <option value="${cat.id}">
                      ${cat.icon ? `${cat.icon} ` : ''}${cat.name}
                    </option>
                  `)}
                  <option value="__new__">+ Nueva categoría</option>
                </select>
              </div>
              ${isAgnostic ? html`
                <div class="form-group">
                  <label>Notas</label>
                  <textarea
                    .value=${this.editItemNotes}
                    @input=${(e) => this.editItemNotes = e.target.value}
                    placeholder="Notas opcionales..."
                  ></textarea>
                </div>
                <div class="form-group">
                  <label>Prioridad</label>
                  <select
                    .value=${this.editItemPriority}
                    @change=${(e) => this.editItemPriority = e.target.value}
                  >
                    <option value="">Sin prioridad</option>
                    ${PRIORITIES.map(p => html`
                      <option value="${p.id}">${p.icon} ${p.name}</option>
                    `)}
                  </select>
                </div>
              ` : html`
                ${this.editItemIsChecklist ? '' : html`
                  <div class="form-group">
                    <label>Cantidad</label>
                    <input
                      type="number"
                      min="1"
                      .value=${this.editItemQuantity}
                      @input=${(e) => this.editItemQuantity = parseInt(e.target.value) || 1}
                    />
                  </div>
                  <div class="form-group">
                    <label>Unidad</label>
                    <select
                      .value=${this.editItemUnit}
                      @change=${(e) => this.editItemUnit = e.target.value}
                    >
                      ${UNITS.map(unit => html`
                        <option value="${unit.id}">${unit.name}</option>
                      `)}
                    </select>
                  </div>
                `}
              `}
              <div class="checklist-option">
                <input
                  type="checkbox"
                  id="edit-is-checklist"
                  .checked=${this.editItemIsChecklist}
                  @change=${this._handleEditIsChecklistChange}
                />
                <label for="edit-is-checklist">Es sublista</label>
              </div>
              ${this.editItemIsChecklist ? html`
                <div class="checklist-builder">
                  <div class="checklist-builder-title">Subelementos de "${this.editItemName || 'sublista'}"</div>
                  ${this.editChecklistItems.length > 0 ? html`
                    <div class="checklist-builder-items">
                      ${this.editChecklistItems.map((item, index) => html`
                        <div class="checklist-builder-item">
                          <span>${item.checked ? '☑' : '☐'}</span>
                          <input
                            type="text"
                            class="checklist-builder-text"
                            .value=${item.text}
                            @input=${(e) => this._handleEditChecklistItemTextUpdate(index, e.target.value)}
                          />
                          ${this.listType === 'shopping' ? html`
                            <input
                              type="number"
                              min="1"
                              class="checklist-builder-qty"
                              .value=${item.quantity ?? 1}
                              @input=${(e) => this._handleEditChecklistItemQuantityUpdate(index, e.target.value)}
                            />
                            <select
                              class="checklist-builder-unit"
                              .value=${item.unit || 'unidad'}
                              @change=${(e) => this._handleEditChecklistItemUnitUpdate(index, e.target.value)}
                            >
                              ${UNITS.map(unit => html`
                                <option value="${unit.id}">${unit.name}</option>
                              `)}
                            </select>
                          ` : ''}
                          <button type="button" @click=${() => this._handleRemoveEditChecklistItem(index)} title="Eliminar">✕</button>
                        </div>
                      `)}
                    </div>
                  ` : ''}
                  <div class="checklist-builder-add">
                    <input
                      type="text"
                      class="checklist-builder-text"
                      placeholder="Añadir subelemento..."
                      .value=${this.editChecklistItemText}
                      @input=${this._handleEditChecklistItemTextChange}
                      @keydown=${this._handleEditChecklistBuilderKeydown}
                    />
                    ${this.listType === 'shopping' ? html`
                      <input
                        type="number"
                        min="1"
                        class="checklist-builder-qty"
                        .value=${this.editChecklistItemQuantity}
                        @input=${(e) => this.editChecklistItemQuantity = parseInt(e.target.value) || 1}
                      />
                      <select
                        class="checklist-builder-unit"
                        .value=${this.editChecklistItemUnit}
                        @change=${(e) => this.editChecklistItemUnit = e.target.value}
                      >
                        ${UNITS.map(unit => html`
                          <option value="${unit.id}">${unit.name}</option>
                        `)}
                      </select>
                    ` : ''}
                    <button type="button" @click=${this._handleAddEditChecklistItem}>+ Añadir</button>
                  </div>
                </div>
              ` : ''}
              ${this._showNewCategoryForm ? html`
                <div class="new-category-form" style="margin-top: 1rem;">
                  <div class="new-category-form-title">Nueva categoría</div>
                  <div class="new-category-form-row">
                    <input
                      type="text"
                      placeholder="Nombre de la categoría"
                      .value=${this._newCategoryName}
                      @input=${this._handleNewCategoryNameChange}
                    />
                    ${this.listType === 'shopping' ? html`
                      <input
                        type="text"
                        placeholder="📦"
                        .value=${this._newCategoryIcon}
                        @input=${this._handleNewCategoryIconChange}
                        style="width: 50px; text-align: center;"
                        maxlength="4"
                      />
                    ` : ''}
                  </div>
                  <div class="new-category-form-row">
                    <div class="color-picker">
                      ${CATEGORY_COLORS.map(color => html`
                        <button
                          type="button"
                          class="color-option ${this._newCategoryBgColor === color.bgColor ? 'selected' : ''}"
                          style="background: ${color.bgColor}"
                          @click=${() => this._selectCategoryColor(color)}
                          title=${color.name}
                        ></button>
                      `)}
                    </div>
                  </div>
                  <div class="new-category-form-actions">
                    <button type="button" class="btn-cancel-category" @click=${this._closeNewCategoryForm}>
                      Cancelar
                    </button>
                    <button type="button" class="btn-create-category" @click=${this._handleCreateCategory}>
                      Crear
                    </button>
                  </div>
                </div>
              ` : ''}
              <div class="edit-modal-actions">
                <button type="button" class="btn-cancel" @click=${this._handleCancelEdit}>
                  Cancelar
                </button>
                <button type="submit" class="btn-save">
                  Guardar
                </button>
              </div>
            </form>
          </div>
        </div>
      ` : ''}

      <!-- Lightbox para imágenes de productos -->
      ${this._lightboxImageUrl ? html`
        <div class="image-lightbox" @click=${this._hideImageLightbox}>
          <img src="${this._lightboxImageUrl}" alt="Imagen del producto" @click=${(e) => e.stopPropagation()}>
        </div>
      ` : ''}
    `;
  }
}

if (!customElements.get('hc-shopping-list')) {
  customElements.define('hc-shopping-list', HcShoppingList);
}
