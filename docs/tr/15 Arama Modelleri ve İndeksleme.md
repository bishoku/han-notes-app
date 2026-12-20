---
type: reference
tags: [han, tr, embedding]
---

# Türkçe ve İngilizce için hangi embedding modeli?

İki dilli HAN wikisi için **Multilingual E5 Small** iyi bir başlangıçtır. Arama modelinin işi soru ve not parçalarını sayısal vektörlere çevirmektir. Sohbet yanıtını ayrı bir dil modeli üretir.

| Arama modeli | İndirme | Boyut | İlk tercih |
| --- | --- | --- | --- |
| MiniLM L6 | 24 MB | 384 | Hafif İngilizce arama |
| Multilingual E5 Small | 135 MB | 384 | Genel Türkçe ve İngilizce |
| Multilingual MiniLM L12 | 135 MB | 384 | Kısa çok dilli metinler |
| Multilingual E5 Base | 296 MB | 768 | Daha fazla bellek ayrılabilen cihazlar |

## Modeli indirme ve değiştirme

Hızlı aramada **Model seç** düğmesini açın. Modeli seçip **İndir ve etkinleştir** deyin. Dosyalar GitHub Pages üzerinden alınır. Model tarayıcıda çalışır. Eski uyumlu indirmeler önbellekten kullanılabilir. İndirme boyutu toplam bellek kullanımını göstermez.

Model değiştiğinde anlamsal indeks yeni modele göre oluşturulur. Markdown notları korunur. İndeksleme sürerken kelime araması çalışır. Ayarlarda etkin modeli ve indekslenen parça sayısını kontrol edin.

## Yeni notlar her seferinde baştan mı indekslenir?

HAN çalışma alanının dosya ve içerik bilgilerini saklar. Yeni veya değişmiş notlar işlenir, uyumlu parçalar yeniden kullanılır. Yerel klasörde dosya listesini kontrol etmek gerekebilir. **Yeniden İndeksle** mevcut notları yeniden işler. **İndeksleri Sıfırla** arama verisini kaldırır, not silme işlemi değildir.

## İndekslemeyi nasıl hızlandırırım?

**Ayarlar → Entegrasyonlar & AI** içinde **Performans** modunu deneyin. Daha fazla bellek ve enerji kullanabilir. **Dengeli** genel kullanım, **Ekonomik** pil ve düşük kaynak tüketimi içindir. Yazarken, arama yaparken veya sekme arka plandayken işlem yükü uyarlanır.

---

[[00 Buradan Başla]]  ·  [[14 Arama ve Komut Paleti]]  ·  [[17 RAG ve Model Araçları]]  ·  [[24 PWA ve Sorun Giderme]]
