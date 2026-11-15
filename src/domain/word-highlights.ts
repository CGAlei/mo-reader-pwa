export interface WordHighlightState {
  saved: boolean;
  tutor: boolean;
  tutorAudio: boolean;
  selected: boolean;
}

export function wordHighlightClass(state: WordHighlightState): string {
  const classes = ['word'];
  if (state.saved) classes.push('saved');
  if (state.tutor) {
    classes.push('tutor');
    if (state.tutorAudio) classes.push('tutor-audio');
  }
  if (state.selected) classes.push('excerpt-selected');
  return classes.join(' ');
}
