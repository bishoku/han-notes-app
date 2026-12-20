---
type: guide
tags: [han, tr, pwa]
---

# Kurulum, görünüm ve çevrimdışı erişim

Tarayıcıda [HAN Notes](https://bishoku.github.io/han-notes-app/) sayfasını açın. Kurulum destekleniyorsa adres çubuğundaki yükleme simgesini veya tarayıcı menüsündeki uygulama yükleme seçeneğini kullanın. Mobilde ana ekrana ekleme seçeneğini kontrol edin. PWA kendi penceresinde açılabilir.

## Dil, tema ve yazı boyutu

`Cmd/Ctrl+,` ile Ayarlar'ı açın. Genel ayarlarda Türkçe veya İngilizceyi ve açık ya da koyu temayı seçin. Dil seçimi mevcut notları çevirmez. Editör başlığından küçük, orta veya büyük yazı boyutunu deneyin. Uzun metinde kenar çubuklarını kapatıp durum çubuğundan kelime sayısına ve tahmini okuma süresine bakabilirsiniz.

## Çevrimdışı çalışmadan önce

İlk açılışı çevrimiçiyken tamamlayın. İstediğiniz modeli etkinleştirin ve gerekli OCR paketlerinin yüklenmesi için örnek bir PDF deneyin. Ağ bağlantısını kesip bir not açarak sınayın. Uzak LLM, dış görseller ve sunucu yedekleri çevrimdışı çalışmayabilir.

## PWA “Başlatılıyor” ekranında kaldıysa

1. Açık diğer penceredeki değişikliklerin kaydedildiğini kontrol edin. Güncelleme uyarısı varsa **Yenile** seçin.
2. **Tekrar dene** seçeneğini kullanın. Yerel klasör kullanıyorsanız taşınmadığını kontrol edip yeniden izin verin.
3. HAN pencerelerini kapatın, tarayıcıdan tamamen çıkıp aynı profilde tekrar başlatın. Normal sekme PWA'yı otomatik açabilir.
4. Site verilerini silmeyin. IndexedDB notlarını ve geçmişi kaybedebilirsiniz. Devam ederse hata metnini, tarayıcıyı ve depolama türünü kaydedin.

---

[[00 Buradan Başla]]  ·  [[02 Çalışma Alanları ve Depolama]]  ·  [[15 Arama Modelleri ve İndeksleme]]  ·  [[19 Not Geçmişi ve Kurtarma]]
