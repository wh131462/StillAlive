import { Image, StyleSheet, Text, View } from 'react-native';
import { SymbolView } from 'expo-symbols';
import type { Book, Media } from '@still-alive/types';
import { colors, getActiveColorTheme, typography } from '@still-alive/tokens';
import { createThemedStyles, withAlpha } from '../../shared/theme/app-theme';
import { hardcoverStamp, hardcoverToneForBook } from './book-visuals';

export function BookListCover({ books, media, size }: { books: Book[]; media: Media[]; size: number }) {
  const visibleBooks = books.slice(0, 3);
  const bookWidth = Math.round(size * (visibleBooks.length === 1 ? 0.5 : 0.42));
  const bookHeight = Math.round(size * (visibleBooks.length === 1 ? 0.68 : 0.6));

  return (
    <View style={[styles.frame, { width: size, height: size, borderRadius: Math.min(12, size * 0.12) }]} testID="book-list-cover">
      {visibleBooks.length ? visibleBooks.map((book, index) => {
        const cover = book.coverMediaId ? media.find((item) => item.id === book.coverMediaId) : null;
        const tone = hardcoverToneForBook(book);
        const position = bookPosition(index, visibleBooks.length, size, bookWidth);
        return (
          <View
            key={book.id}
            style={[
              styles.book,
              position,
              {
                width: bookWidth,
                height: bookHeight,
                backgroundColor: tone.bg,
                borderColor: withAlpha(tone.frame, 0.72),
              },
            ]}
            testID={`book-list-fan-${index}`}
          >
            {cover ? (
              <Image accessibilityLabel={`${book.title} 封面`} resizeMode="cover" source={{ uri: cover.localPath }} style={styles.image} />
            ) : (
              <Text numberOfLines={1} style={[styles.initial, { color: tone.ink }]}>{hardcoverStamp(book.title)}</Text>
            )}
            <View style={[styles.spineSeam, { backgroundColor: withAlpha(tone.spine, 0.42), pointerEvents: 'none' }]} />
          </View>
        );
      }) : (
        <SymbolView name={{ android: 'library_books', ios: 'books.vertical', web: 'library_books' }} size={Math.round(size * 0.34)} tintColor={colors.life} type="hierarchical" />
      )}
    </View>
  );
}

function bookPosition(index: number, count: number, size: number, bookWidth: number) {
  if (count === 1) return { left: Math.round((size - bookWidth) / 2), top: Math.round(size * 0.16), zIndex: 1 };
  if (index === 0) return { left: Math.round(size * 0.11), top: Math.round(size * 0.22), transform: [{ rotate: '-8deg' }], zIndex: 1 };
  if (index === 1) return { right: Math.round(size * 0.11), top: Math.round(size * 0.19), transform: [{ rotate: '8deg' }], zIndex: 2 };
  return { left: Math.round((size - bookWidth) / 2), top: Math.round(size * 0.1), zIndex: 3 };
}

const styles = createThemedStyles(() => ({
  frame: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.sheetSubtle,
  },
  book: {
    position: 'absolute',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    boxShadow: getActiveColorTheme() === 'midnight'
      ? '0 8px 16px rgba(0, 0, 0, 0.55)'
      : '0 6px 12px rgba(18, 26, 22, 0.18)',
  },
  image: { width: '100%', height: '100%' },
  initial: { fontFamily: typography.display, fontSize: 16, fontWeight: '600' },
  spineSeam: { position: 'absolute', top: 0, bottom: 0, left: 0, width: 3 },
}));
