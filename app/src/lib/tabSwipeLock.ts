// DARKLINK — قفل مشترك لسحب التبويبات
// لما صف محادثة بيتسحب (Swipeable مفتوح/بيتسحب)، سحبة التبويبات
// (TabSwipe) لازم تستنى — وإلا السحبة الواحدة بتنفّذ الاتنين مع بعض
// (الصف بيتفتح والتبويب بيتبدّل) وده التهنيج اللي كان بيحصل.
let rowSwipeActive = false;

export function setTabSwipeLocked(locked: boolean) {
  rowSwipeActive = locked;
}

export function isTabSwipeLocked() {
  return rowSwipeActive;
}
