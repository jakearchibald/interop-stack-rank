import { Fragment, type FunctionComponent } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import PointerTracker from '../utils/PointerTracker';

import * as styles from './styles.module.css';
import * as itemStyles from './RankingItem/styles.module.css';
import type { User } from '../../shared/user-data';
import type { RankingItem as RankingItemData } from './types';
import { itemsById, useRankingSignals } from './useRankingSignals';
import { useComputed, useSignal } from '@preact/signals';
import RankingItem from './RankingItem';
import { classes } from '../utils/classes';
import { pushToastMessage } from '../Toasts/useToastData';
import PairSorter from './PairSorter';
import * as pairSorterStyles from './PairSorter/styles.module.css';
import {
  answersToList,
  removeContradictedAnswers,
} from './PairSorter/storedAnswers';
import * as rootStyles from '../styles.module.css';
import { viewTransitionWithTypes } from '../utils/viewTransition';
import sortSVG from '../icons/sort.svg?raw';
import shareSVG from '../icons/share.svg?raw';
import closeSVG from '../icons/close.svg?raw';
import * as utilStyles from '../utils.module.css';

function getUnscaledPosition(rect: DOMRect, scale: number) {
  const centerX = rect.x + rect.width / 2;
  const centerY = rect.y + rect.height / 2;
  const unscaledWidth = rect.width / scale;
  const unscaledHeight = rect.height / scale;
  return {
    x: centerX - unscaledWidth / 2,
    y: centerY - unscaledHeight / 2,
  };
}

interface DoFlipOptions {
  /**
   * The anim ID of an element to keep above the others while animating, such
   * as the item being moved.
   */
  raisedAnimId?: string;
}

function doFlip(container: HTMLElement, { raisedAnimId }: DoFlipOptions = {}) {
  // Get current item positions
  const initialStyles: Record<
    string,
    { x: number; y: number; opacity: string; zIndex: string; scale: string }
  > = {};

  for (const el of container.querySelectorAll('[data-anim-id]')) {
    if (!(el instanceof HTMLElement)) continue;
    const animId = el.dataset.animId;
    if (!animId) continue;
    const rect = el.getBoundingClientRect();
    const computedStyle = getComputedStyle(el);
    const scale = parseFloat(computedStyle.scale) || 1;
    const unscaledPos = getUnscaledPosition(rect, scale);
    initialStyles[animId] = {
      x: unscaledPos.x,
      y: unscaledPos.y,
      opacity: computedStyle.opacity,
      zIndex: computedStyle.zIndex,
      scale: computedStyle.scale,
    };
  }

  requestAnimationFrame(() => {
    for (const el of container.querySelectorAll('[data-anim-id]')) {
      if (!(el instanceof HTMLElement)) continue;
      const animId = el.dataset.animId;
      if (!animId) continue;
      const rect = el.getBoundingClientRect();
      const initial = initialStyles[animId];
      if (!initial) continue;

      const currentScale = parseFloat(getComputedStyle(el).scale) || 1;
      const currentUnscaledPos = getUnscaledPosition(rect, currentScale);

      // Optimise by skipping anims that are completely offscreen
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;

      const startAndEndOutOfView = [initial, currentUnscaledPos].every(
        (pos) =>
          pos.x < -el.offsetWidth ||
          pos.y < -el.offsetHeight ||
          pos.x > viewportWidth ||
          pos.y > viewportHeight,
      );

      if (startAndEndOutOfView) continue;

      const deltaX = initial.x - currentUnscaledPos.x;
      const deltaY = initial.y - currentUnscaledPos.y;

      el.animate(
        {
          offset: 0,
          transform: `translate(${deltaX}px, ${deltaY}px)`,
          opacity: initial.opacity,
          scale: initial.scale,
        },
        { duration: 250, easing: 'ease' },
      );

      if (animId === raisedAnimId) {
        el.animate({ zIndex: ['1', '1'] }, { duration: 250 });
      } else {
        el.animate(
          {
            offset: 0,
            zIndex: initial.zIndex,
          },
          { duration: 250, easing: 'step-end' },
        );
      }
    }
  });
}

const tooManyDismissedKey = 'tooManyMessageDismissed';

/** Beyond this, users are nudged to rank fewer items. */
const recommendedMaxRanked = 15;

export type RankingItem = RankingItemData;

interface Props {
  user: User;
  onUnauthenticated: () => void;
  readOnly?: boolean;
}

const Ranker: FunctionComponent<Props> = ({
  user,
  onUnauthenticated,
  readOnly,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const { rankedItems, unrankedItems, pairAnswers } = useRankingSignals(user, {
    readOnly,
  });
  const sorting = useSignal(false);
  const tooManyRanked = useComputed(
    () => rankedItems.value.length > recommendedMaxRanked,
  );
  const tooManyDismissed = useSignal(
    localStorage.getItem(tooManyDismissedKey) === 'true',
  );

  const dismissTooMany = () => {
    localStorage.setItem(tooManyDismissedKey, 'true');
    tooManyDismissed.value = true;
    doFlip(containerRef.current!);

    // The focused button is going away, so move focus to the ranked list.
    requestAnimationFrame(() => {
      const button = containerRef.current?.querySelector<HTMLElement>(
        `.${styles.rankedList} button`,
      );
      button?.focus({ preventScroll: true });
    });
  };

  const insertBeforeId = (
    item: RankingItem,
    targetList: 'ranked' | 'unranked',
    beforeId: number | null,
  ) => {
    // The sorter works from its own copy of the order, so manual changes end it.
    sorting.value = false;

    const focusedElement = document.activeElement as HTMLElement | null;
    const parentItem = focusedElement?.closest('[data-item-id]');

    const destinationList =
      targetList === 'ranked' ? rankedItems : unrankedItems;

    // Remove from lists
    rankedItems.value = rankedItems.value.filter((i) => i.id !== item.id);
    unrankedItems.value = unrankedItems.value.filter((i) => i.id !== item.id);

    // Determine the index to insert at in the destination list
    const insertIndex =
      beforeId !== null
        ? destinationList.value.findIndex((i) => i.id === beforeId)
        : destinationList.value.length;

    // Insert into destination list at the correct position
    if (insertIndex === -1) {
      destinationList.value = [...destinationList.value, item];
    } else {
      destinationList.value = [
        ...destinationList.value.slice(0, insertIndex),
        item,
        ...destinationList.value.slice(insertIndex),
      ];
    }

    if (targetList === 'ranked') {
      removeContradictedAnswers(
        pairAnswers,
        rankedItems.value.map((i) => i.id),
        item.id,
      );
    }

    queueMicrotask(() => {
      // Eg mouse click
      if (!focusedElement) return;

      if (focusedElement.isConnected) {
        focusedElement.focus({ preventScroll: true });
        return;
      }

      // Otherwise, throw focus to the first button in the moved item.
      if (!parentItem) return;
      // Get a new ref, as it may not be the same === element.
      const newItem = containerRef.current?.querySelector(
        `[data-item-id="${item.id}"]`,
      );
      if (!newItem) return;
      const button = newItem.querySelector('button');
      if (button) button.focus({ preventScroll: true });
    });

    postRankings();
    doFlip(containerRef.current!, { raisedAnimId: `item-${item.id}` });
  };

  const applySortedOrder = (items: RankingItem[]) => {
    rankedItems.value = items;
    postRankings();
    doFlip(containerRef.current!);
  };

  const setSortingWithTransition = (value: boolean) =>
    // The ranked list only gets a view-transition-name during this transition,
    // as it creates a stacking context, which would stop moved items from
    // appearing above the unranked list.
    viewTransitionWithTypes(['ranker-sorting'], () => {
      sorting.value = value;
    });

  const startSorterFromBottom = () => {
    // The top of the list is offscreen, so a view transition wouldn't be seen.
    sorting.value = true;
    // Wait for Preact to render.
    setTimeout(() => {
      containerRef.current
        ?.querySelector('#ranked-proposals')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const closeSorter = async () => {
    const sorterHadFocus = containerRef.current
      ?.querySelector(`.${pairSorterStyles.pairSorter}`)
      ?.contains(document.activeElement);

    await setSortingWithTransition(false);

    if (!sorterHadFocus) return;
    containerRef.current
      ?.querySelector<HTMLElement>(`.${pairSorterStyles.startButton}`)
      ?.focus({ preventScroll: true });
  };

  const nudgeItem = (item: RankingItem) => {
    const itemElement = containerRef.current?.querySelector(
      `[data-item-id="${item.id}"]`,
    );

    if (!itemElement || !(itemElement instanceof HTMLElement)) return;

    itemElement.animate(
      [
        { transform: 'translateY(0)' },
        { transform: 'translateY(-15px)' },
        { transform: 'translateY(0)' },
      ],
      { duration: 300, easing: 'ease' },
    );
  };

  const fetchControllerRef = useRef<AbortController | null>(null);
  const saveStatus = useSignal<'idle' | 'saving' | 'saved' | 'error'>('idle');

  const postRankings = () => {
    if (fetchControllerRef.current) {
      fetchControllerRef.current.abort();
    }

    if (readOnly) return;

    const controller = new AbortController();
    fetchControllerRef.current = controller;

    // Delay showing 'saving', so fast saves don't flicker
    const savingTimeout = setTimeout(() => {
      saveStatus.value = 'saving';
    }, 1000);
    const clearSavingTimeout = () => clearTimeout(savingTimeout);
    controller.signal.addEventListener('abort', clearSavingTimeout);

    const postPromise = (async () => {
      const rankingBody = JSON.stringify({
        ranking: rankedItems.value.map((item) => item.id),
        pairAnswers: answersToList(pairAnswers),
      });
      localStorage.setItem('unsavedRanking', rankingBody);
      localStorage.setItem(
        'unranked',
        JSON.stringify(unrankedItems.value.map((item) => item.id)),
      );

      try {
        const response = await fetch('/api/save-ranking', {
          method: 'POST',
          body: rankingBody,
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
        });

        if (response.ok) {
          localStorage.removeItem('unsavedRanking');
          saveStatus.value = 'saved';
          return;
        }

        saveStatus.value = 'error';

        if (response.status === 401) {
          onUnauthenticated();
          return;
        }

        throw Error(response.statusText || `HTTP ${response.status}`);
      } catch (error: unknown) {
        if (error instanceof Error && error.name === 'AbortError') {
          // Fetch was aborted, likely due to a new request being made
          return;
        }
        saveStatus.value = 'error';
        console.error('Error saving rankings:', error);

        if (error instanceof Error) {
          throw Error(
            `Error saving rankings: ${error.message} (data saved locally)`,
          );
        }
      }
    })();

    postPromise.then(clearSavingTimeout, clearSavingTimeout);
    pushToastMessage({ type: 'saving', until: postPromise });
  };

  useEffect(() => {
    if (localStorage.getItem('unsavedRanking')) {
      postRankings();
    }
  }, []);

  const initialDraggingPositionRef = useRef<{ x: number; y: number } | null>(
    null,
  );
  const draggingItem = useSignal<RankingItem | null>(null);
  const draggingItemHadThreeButtons = useSignal(false);
  const draggingItemWasRanked = useSignal(false);
  const draggingItemRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!containerRef.current || readOnly) return;
    let activeDropZone: HTMLElement | null = null;

    const pointerTracker = new PointerTracker(containerRef.current, {
      start(pointerEvent) {
        if (pointerTracker.currentPointers.length > 0) return false;
        if (!(
          pointerEvent.target instanceof HTMLElement ||
          pointerEvent.target instanceof SVGElement
        )) {
          return false;
        }

        const item = pointerEvent.target.closest(`[data-item-id]`);

        if (!item || !(item instanceof HTMLElement)) return false;

        // For mouse, allow dragging from anywhere except interactive elements.
        // Otherwise (eg touch), restrict dragging to the drag handle.
        {
          if (pointerEvent.pointerType === 'mouse') {
            if (
              pointerEvent.target.closest('a, button, input, select, textarea')
            ) {
              return false;
            }
          } else {
            const handle = pointerEvent.target.closest(
              `.${itemStyles.dragHandle}`,
            );
            if (handle === null) return false;
          }
        }

        const itemId = Number(item.dataset.itemId);
        const itemData = itemsById.get(itemId);
        if (!itemData) return false;

        pointerEvent.preventDefault();

        draggingItemHadThreeButtons.value = item.classList.contains(
          styles.threeButtons,
        );
        draggingItemWasRanked.value =
          item.closest(`.${styles.rankedList}`) !== null;
        draggingItem.value = itemData;

        const itemRect = item.getBoundingClientRect();
        initialDraggingPositionRef.current = { x: itemRect.x, y: itemRect.y };

        queueMicrotask(() => {
          if (!draggingItemRef.current) return;
          draggingItemRef.current.style.width = `${itemRect.width}px`;
          // The dragged item doesn't have buttons, which can make it shorter
          draggingItemRef.current.style.height = `${itemRect.height}px`;
          draggingItemRef.current.style.transform = `translate(${itemRect.x}px, ${itemRect.y}px)`;
        });

        return true;
      },
      move() {
        const startPointer = pointerTracker.startPointers[0];
        const currentPointer = pointerTracker.currentPointers[0];
        if (!draggingItemRef.current || !initialDraggingPositionRef.current) {
          return;
        }

        const deltaY = currentPointer.clientY - startPointer.clientY;
        const { x, y } = initialDraggingPositionRef.current;

        draggingItemRef.current.style.transform = `translate(${x}px, ${
          y + deltaY
        }px)`;

        checkForAutoScroll();

        const element = document.elementFromPoint(
          innerWidth / 2,
          currentPointer.clientY,
        );

        if (element !== activeDropZone) {
          if (activeDropZone) {
            activeDropZone.classList.remove(styles.activeDropZone);
          }
          if (
            element === null ||
            !(element instanceof HTMLElement) ||
            !element.classList.contains(styles.dropTarget)
          ) {
            activeDropZone = null;
            return;
          }
          activeDropZone = element as HTMLElement;
          activeDropZone.classList.add(styles.activeDropZone);
        }
      },
      end(pointerEvent) {
        const draggedItem = draggingItem.value!;
        draggingItem.value = null;
        cancelScrollerFrame();

        if (activeDropZone) {
          activeDropZone.classList.remove(styles.activeDropZone);
          activeDropZone = null;
        }

        const element = document.elementFromPoint(
          innerWidth / 2,
          pointerEvent.clientY,
        );

        if (
          element === null ||
          !(element instanceof HTMLElement) ||
          !element.classList.contains(styles.dropTarget)
        ) {
          doFlip(containerRef.current!);
          return;
        }

        const targetList = element.dataset.targetList as 'ranked' | 'unranked';

        const beforeId = Number(element.dataset.targetBeforeId) || null;
        insertBeforeId(draggedItem, targetList, beforeId);
      },
    });

    let animFrameId: number | null = null;
    let lastAnimationTime = 0;
    const scrollThreshold = 25;

    const checkForAutoScroll = () => {
      if (animFrameId !== null) return;
      const currentY = pointerTracker.currentPointers[0].clientY;
      const inBounds =
        currentY <= scrollThreshold ||
        currentY >= window.innerHeight - scrollThreshold;

      if (!inBounds) return;

      animFrameId = requestAnimationFrame(scrollerFrame);
      lastAnimationTime = document.timeline.currentTime as number;
    };

    const cancelScrollerFrame = () => {
      if (animFrameId === null) return;
      cancelAnimationFrame(animFrameId);
      animFrameId = null;
    };

    const scrollerFrame = (now: number) => {
      animFrameId = null;
      const currentY = pointerTracker.currentPointers[0].clientY;
      const delta = now - lastAnimationTime;

      const scrollAmount = Math.ceil(delta / 2.5);

      if (currentY <= scrollThreshold) {
        // Scroll up
        window.scrollBy({ top: -scrollAmount, behavior: 'instant' });
      } else if (currentY >= window.innerHeight - 100) {
        // Scroll down
        window.scrollBy({ top: scrollAmount, behavior: 'instant' });
      }
      checkForAutoScroll();
    };

    return () => {
      pointerTracker.stop();
    };
  }, [readOnly]);

  const canSort = !readOnly && rankedItems.value.length > 1;
  const canShare = rankedItems.value.length > 0;

  return (
    <div ref={containerRef} class={styles.rankingContainer}>
      <h2 class={styles.sectionTitle} id="ranked-proposals">
        <span>
          Ranked proposals{' '}
          <span class={`${styles.nowrap} ${styles.subtle}`}>
            (top = most important)
          </span>
        </span>
      </h2>
      {!readOnly && (
        <p
          class={classes({
            [styles.saveStatus]: true,
            [styles.saveError]: saveStatus.value === 'error',
          })}
        >
          {saveStatus.value === 'idle'
            ? 'Changes are saved automatically'
            : saveStatus.value === 'saving'
              ? 'Saving…'
              : saveStatus.value === 'saved'
                ? '✓ Saved'
                : "Couldn't save. Your changes are kept in this browser and will be retried."}
        </p>
      )}
      {canSort && sorting.value ? (
        <PairSorter
          items={rankedItems.value}
          answers={pairAnswers}
          onReorder={applySortedOrder}
          onAnswersChange={postRankings}
          onClose={closeSorter}
        />
      ) : (
        canShare && (
          <div class={styles.topButtons}>
            {canSort && (
              <button
                class={`${rootStyles.button} ${pairSorterStyles.startButton}`}
                onClick={() => setSortingWithTransition(true)}
              >
                <span
                  class={pairSorterStyles.startIcon}
                  dangerouslySetInnerHTML={{ __html: sortSVG }}
                />
                Help me order these
              </button>
            )}
            <a
              href="/share/"
              class={`${rootStyles.button} ${rootStyles.neutralButton} ${styles.shareButton}`}
            >
              <span
                class={pairSorterStyles.startIcon}
                dangerouslySetInnerHTML={{ __html: shareSVG }}
              />
              Share
            </a>
          </div>
        )
      )}
      {!readOnly && tooManyRanked.value && !tooManyDismissed.value && (
        <div class={styles.tooManyMessage}>
          <p>
            Wow! That's a lot to rank! We recommend ranking{' '}
            {recommendedMaxRanked} or fewer (you've ranked{' '}
            {rankedItems.value.length}). Stick to your favorites. Or, ignore us
            and carry on! We'll still use the data.
          </p>
          <button
            class={`${rootStyles.button} ${styles.dismissButton}`}
            onClick={dismissTooMany}
          >
            <span class={utilStyles.srOnly}>Dismiss</span>
            <span dangerouslySetInnerHTML={{ __html: closeSVG }} />
          </button>
        </div>
      )}
      {rankedItems.value.length === 0 ? (
        <div class={styles.noItems} key="no-items">
          <p class={styles.emptyMessage}>
            {readOnly
              ? "You didn't rank anything, and ranking is now closed."
              : "Nothing ranked yet. Start by going through the list below, and add all the things you're particularly excited about."}
          </p>
          {draggingItem.value && (
            <div
              class={`${styles.dropTarget} ${styles.firstDropTarget}`}
              data-target-list="ranked"
            />
          )}
        </div>
      ) : (
        <ol
          class={`${styles.rankList} ${styles.rankedList}`}
          key="ranked-items"
        >
          {rankedItems.value.map((item, index, arr) => (
            <Fragment key={item.id}>
              {draggingItem.value &&
                index === 0 &&
                item.id !== draggingItem.value.id && (
                  <li
                    class={styles.dropTarget}
                    key={`drop-target-before-${item.id}`}
                    data-target-list="ranked"
                    data-target-before-id={item.id}
                  />
                )}
              <li
                key={item.id}
                class={classes({
                  [styles.beingDragged]: draggingItem.value?.id === item.id,
                })}
              >
                <RankingItem
                  item={item}
                  showUpButton={readOnly ? false : true}
                  showDownButton={readOnly ? false : true}
                  showRemoveButton={!readOnly && tooManyRanked.value}
                  showDragHandle={!readOnly}
                  onRemove={() =>
                    insertBeforeId(
                      item,
                      'unranked',
                      unrankedItems.value[0]?.id ?? null,
                    )
                  }
                  animId={
                    draggingItem.value?.id === item.id
                      ? null
                      : `item-${item.id}`
                  }
                  onMoveUp={() => {
                    if (index === 0) {
                      nudgeItem(item);
                      return;
                    }
                    insertBeforeId(item, 'ranked', arr[index - 1]?.id);
                  }}
                  onMoveDown={() => {
                    if (index === arr.length - 1) {
                      insertBeforeId(
                        item,
                        'unranked',
                        unrankedItems.value[0]?.id ?? null,
                      );
                    } else {
                      insertBeforeId(
                        item,
                        'ranked',
                        arr[index + 2]?.id ?? null,
                      );
                    }
                  }}
                />
              </li>
              {draggingItem.value &&
                item.id !== draggingItem.value.id &&
                draggingItem.value.id !== arr[index + 1]?.id && (
                  <li
                    class={styles.dropTarget}
                    key={`drop-target-after-${item.id}`}
                    data-target-list="ranked"
                    data-target-before-id={arr[index + 1]?.id ?? ''}
                  />
                )}
            </Fragment>
          ))}
        </ol>
      )}

      <h2 class={styles.sectionTitle} data-anim-id="unranked-heading">
        No opinion / less interested
      </h2>
      {unrankedItems.value.length === 0 ? (
        <div class={styles.noItems} key="no-unranked-items">
          <p class={styles.emptyMessage}>All items are ranked</p>
          {draggingItem.value && (
            <div
              class={`${styles.dropTarget} ${styles.firstDropTarget}`}
              data-target-list="unranked"
            />
          )}
        </div>
      ) : (
        <ol class={styles.rankList} key="unranked-items">
          {unrankedItems.value.map((item, index, arr) => (
            <Fragment key={item.id}>
              {draggingItem.value &&
                index === 0 &&
                item.id !== draggingItem.value.id && (
                  <li
                    class={styles.dropTarget}
                    key={`drop-target-before-${item.id}`}
                    data-target-list="unranked"
                    data-target-before-id={item.id}
                  />
                )}
              <li
                key={item.id}
                class={classes({
                  [styles.beingDragged]: draggingItem.value?.id === item.id,
                })}
              >
                <RankingItem
                  item={item}
                  showAddButton={readOnly ? false : true}
                  showDragHandle={!readOnly}
                  onAdd={() => insertBeforeId(item, 'ranked', null)}
                  animId={
                    draggingItem.value?.id === item.id
                      ? null
                      : `item-${item.id}`
                  }
                />
              </li>
              {draggingItem.value &&
                item.id !== draggingItem.value.id &&
                draggingItem.value.id !== arr[index + 1]?.id && (
                  <li
                    class={styles.dropTarget}
                    key={`drop-target-after-${item.id}`}
                    data-target-list="unranked"
                    data-target-before-id={arr[index + 1]?.id ?? ''}
                  />
                )}
            </Fragment>
          ))}
        </ol>
      )}
      {canSort && !sorting.value && (
        <button
          class={`${rootStyles.button} ${pairSorterStyles.startButton} ${styles.bottomStartButton}`}
          onClick={startSorterFromBottom}
        >
          <span
            class={pairSorterStyles.startIcon}
            dangerouslySetInnerHTML={{ __html: sortSVG }}
          />
          Help me rank the items I selected
        </button>
      )}

      <div class={styles.draggingItemContainer} ref={draggingItemRef}>
        {draggingItem.value && (
          <RankingItem
            item={draggingItem.value}
            animId={`item-${draggingItem.value.id}`}
            showDragHandle={!readOnly}
            reserveThreeButtonSpace={draggingItemHadThreeButtons.value}
            reserveRankSpace={draggingItemWasRanked.value}
          />
        )}
      </div>
    </div>
  );
};

export default Ranker;
