
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  CalendarDays,
  Camera,
  Check,
  ChevronDown,
  Clock3,
  ImagePlus,
  Minus,
  Plus,
  UploadCloud,
  Edit2,
  FileImage,
  ScanSearch,
  X,
} from '../../../components/ui/DsIcons';
import { HeaderBellButton } from '../../notifications/HeaderBellButton';

import { CatalogueApi } from '../services/api';
import { Category } from '../types';
import { useMs1Profile, headerInitials } from '../../reservations/useMs1Profile';

const inputClass =
  'w-full h-[42px] rounded-[12px] border border-black/15 bg-white px-4 text-[13px] text-[#0B2C25] outline-none focus:border-[#0B2C25] focus:ring-2 focus:ring-[#0B2C25]/10';

const labelClass = 'mb-1.5 block text-[13px] font-medium text-black sm:mb-2 sm:text-[15px]';

const cardClass = 'rounded-[20px] bg-white p-4 sm:rounded-[30px] sm:p-8 lg:p-[43px]';

const today = () => {
  const date = new Date();
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60000)
    .toISOString()
    .slice(0, 10);
};

const formatDate = (value: string) => {
  if (!value) return '—';

  return new Date(`${value}T12:00:00`).toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
};

export const CreateOfferPage: React.FC = () => {
  const navigate = useNavigate();
  // En-tête synchronisé avec le vrai profil MS1 (photo réelle, initiales en secours)
  const profileUser = useMs1Profile();
  const [avatarError, setAvatarError] = useState(false);
  useEffect(() => {
    setAvatarError(false);
  }, [profileUser?.avatarUrl]);

  // General state
  const [step, setStep] = useState(1);
  const [categories, setCategories] = useState<Category[]>([]);
  const [shopId, setShopId] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [submittingMessage, setSubmittingMessage] = useState('Publication en cours…');
  const [error, setError] = useState<string | null>(null);

  // Product information
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [photos, setPhotos] = useState<File[]>([]);
  const [photoPreviews, setPhotoPreviews] = useState<string[]>([]);

  // Price and stock
  const [originalPrice, setOriginalPrice] = useState<number | ''>('');
  const [discountedPrice, setDiscountedPrice] = useState<number | ''>('');
  const [quantity, setQuantity] = useState(1);
  const [expiryDate, setExpiryDate] = useState(today());
  // Aucun créneau pré-rempli codé en dur : le commerçant choisit ses horaires.
  const [pickupStart, setPickupStart] = useState('');
  const [pickupEnd, setPickupEnd] = useState('');

  // Packaging and date verification
  const [isPackaged, setIsPackaged] = useState(true);
  const [datePhoto, setDatePhoto] = useState<File | null>(null);
  const [datePhotoPreview, setDatePhotoPreview] = useState('');
  const datePhotoInputRef = useRef<HTMLInputElement>(null);
  const datePhotoStep3InputRef = useRef<HTMLInputElement>(null);

  // Load categories and merchant shop ID
  useEffect(() => {
    let active = true;

    Promise.all([
      CatalogueApi.getCategories(),
      CatalogueApi.getMerchantDashboard(),
    ])
      .then(([cats, dashboard]) => {
        if (!active) return;

        setCategories(cats);
        setCategoryId(cats[0]?.id ?? '');
        setShopId(dashboard.shops?.[0]?.id ?? '');
      })
      .catch(() => {
        if (active) {
          setError(
            "Impossible de charger les informations nécessaires à la création de l'offre."
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  // Clean up temporary image URLs
  useEffect(() => {
    return () => {
      photoPreviews.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [photoPreviews]);

  useEffect(() => {
    return () => {
      if (datePhotoPreview) {
        URL.revokeObjectURL(datePhotoPreview);
      }
    };
  }, [datePhotoPreview]);

  // Calculate discount
  const discount = useMemo(() => {
    if (
      typeof originalPrice !== 'number' ||
      typeof discountedPrice !== 'number' ||
      originalPrice <= 0
    ) {
      return null;
    }

    return Math.round(
      (1 - discountedPrice / originalPrice) * 100
    );
  }, [originalPrice, discountedPrice]);

  // Product photo selection
  const handlePhotos = (files: FileList | null) => {
    if (!files) return;

    const selected = Array.from(files)
      .filter(
        (file) =>
          ['image/jpeg', 'image/png'].includes(file.type) &&
          file.size <= 5 * 1024 * 1024
      )
      .slice(0, 5);

    photoPreviews.forEach((url) => URL.revokeObjectURL(url));

    setPhotos(selected);
    setPhotoPreviews(
      selected.map((file) => URL.createObjectURL(file))
    );
  };

  // Date photo selection
  const handleDatePhoto = (file: File | null) => {
    if (!file) return;

    if (!['image/jpeg', 'image/png'].includes(file.type)) {
      setError('Veuillez choisir une image JPG ou PNG.');
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setError('La photo de la date ne doit pas dépasser 5 Mo.');
      return;
    }

    setError(null);
    setDatePhoto(file);
    setDatePhotoPreview(URL.createObjectURL(file));
  };

  // Efface la photo de la date (bouton ✕) pour pouvoir en choisir une
  // nouvelle — y compris le même fichier (réinitialisation des inputs).
  const clearDatePhoto = () => {
    if (datePhotoPreview) {
      URL.revokeObjectURL(datePhotoPreview);
    }
    setDatePhoto(null);
    setDatePhotoPreview('');
    if (datePhotoInputRef.current) datePhotoInputRef.current.value = '';
    if (datePhotoStep3InputRef.current) datePhotoStep3InputRef.current.value = '';
  };

  // Validate each step
  const validateStep = () => {
    setError(null);

    if (step === 1) {
      // Mêmes minima que MS2 (CreateOfferSerializer) pour ne pas découvrir
      // le rejet seulement à la publication.
      if (name.trim().length < 3) {
        setError('Le nom du produit doit comporter au moins 3 caractères.');
        return false;
      }

      if (name.trim().length > 120) {
        setError('Le nom du produit doit comporter au plus 120 caractères.');
        return false;
      }

      if (!categoryId) {
        setError('Veuillez choisir une catégorie.');
        return false;
      }

      if (description.trim().length < 10) {
        setError(
          'La description doit comporter au moins 10 caractères (décrivez le produit : contenu, poids, état…).',
        );
        return false;
      }

      if (description.trim().length > 2000) {
        setError('La description doit comporter au plus 2000 caractères.');
        return false;
      }

      if (photos.length === 0) {
        setError('Veuillez ajouter au moins une photo du produit.');
        return false;
      }
    }

    if (step === 2) {
      if (
        originalPrice === '' ||
        originalPrice <= 0 ||
        discountedPrice === '' ||
        discountedPrice <= 0
      ) {
        setError('Veuillez saisir des prix valides.');
        return false;
      }

      if (discountedPrice >= originalPrice) {
        setError(
          "Le prix réduit doit être inférieur au prix d'origine."
        );
        return false;
      }

      if (!Number.isInteger(quantity) || quantity < 1) {
        setError('La quantité disponible doit être un nombre entier d\'au moins 1.');
        return false;
      }

      if (!expiryDate || expiryDate < today()) {
        setError(
          'La date de péremption ne peut pas être dans le passé.'
        );
        return false;
      }

      if (!pickupStart || !pickupEnd) {
        setError('Veuillez choisir les heures de début et de fin du créneau de retrait.');
        return false;
      }

      if (pickupEnd <= pickupStart) {
        setError(
          "L'heure de fin doit être après l'heure de début."
        );
        return false;
      }

      if (new Date(`${expiryDate}T${pickupEnd}:00`) <= new Date()) {
        setError(
          "L'heure de fin du retrait doit être dans le futur (choisissez une heure plus tardive ou une date ultérieure)."
        );
        return false;
      }

      if (isPackaged && !datePhoto) {
        setError(
          "Veuillez ajouter une photo de la date sur l'emballage."
        );
        return false;
      }
    }

    return true;
  };

  // Publish offer through the existing API
  const handlePublish = async () => {
    setError(null);

    if (isPackaged && !datePhoto) {
      setError(
        "Veuillez ajouter une photo de la date sur l'emballage (ou désactivez « Emballé » pour un produit frais).",
      );
      setStep(2);
      return;
    }

    if (!shopId) {
      setError(
        "Aucun commerce n'est associé à ce compte marchand."
      );
      return;
    }

    setSubmitting(true);
    setSubmittingMessage('Création de l’offre…');

    try {
      const isSameDay = !isPackaged && expiryDate === today();

      const created = await CatalogueApi.createOffer({
        productType: isPackaged ? 'PACKAGED' : 'FRESH',
        sameDayExpiry: isSameDay,
        shopId,
        categoryId,
        name: name.trim(),
        description: description.trim(),
        originalPrice: Number(originalPrice),
        discountedPrice: Number(discountedPrice),
        quantityAvailable: quantity,
        expiresAt: new Date(
          `${expiryDate}T${pickupEnd}:00`
        ).toISOString(),
        // Fin de journée de péremption : MS2 refuse un retrait après la
        // péremption ; avec midi, tout créneau du soir était rejeté.
        productExpiryDate: new Date(
          `${expiryDate}T23:59:59`
        ).toISOString(),
      });

      if (photos.length > 0) {
        setSubmittingMessage('Envoi des photos du produit…');
        await CatalogueApi.uploadPhotos(created.id, photos);
      }

      if (isPackaged && datePhoto) {
        setSubmittingMessage('Envoi de la photo de la date…');
        await CatalogueApi.uploadDatePhoto(created.id, datePhoto);
      }

      setSubmittingMessage(
        isPackaged
          ? 'Vérification OCR de la date (max 5 s)…'
          : 'Publication de l’offre…',
      );
      let finalOffer = await CatalogueApi.submitOffer(created.id);

      if (finalOffer.status === 'PENDING_VERIFICATION') {
        const deadline = Date.now() + 5000;
        while (Date.now() < deadline) {
          const waitMs = Math.min(1000, Math.max(0, deadline - Date.now()));
          if (waitMs <= 0) break;
          await new Promise((resolve) => setTimeout(resolve, waitMs));
          const latest = await CatalogueApi.getMyOfferById(created.id).catch(() => null);
          if (latest) {
            finalOffer = latest;
            if (latest.status !== 'PENDING_VERIFICATION') {
              break;
            }
          }
        }
      }

      if (finalOffer.status === 'ACTIVE') {
        navigate('/merchant/my-offers?ocr=published');
      } else if (finalOffer.status === 'REJECTED') {
        navigate('/merchant/pending-offers?ocr=rejected');
      } else {
        navigate('/merchant/pending-offers?ocr=manual');
      }
    } catch (err) {
      // Session expirée/révoquée (401) : message actionnable clair — le
      // formulaire n'est pas perdu, l'utilisateur se reconnecte et réessaie.
      if ((err as any)?.status === 401) {
        setError(
          'Votre session a expiré. Reconnectez-vous puis réessayez — vos informations saisies sont conservées dans ce formulaire.'
        );
      } else {
        setError(
          err instanceof Error
            ? err.message
            : "Une erreur est survenue lors de la création de l'offre."
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const categoryName =
    categories.find((category) => category.id === categoryId)
      ?.nameFr ?? '—';

  const formatPrice = (value: number | '') =>
    value === ''
      ? '—'
      : `${new Intl.NumberFormat('fr-FR').format(value)} DA`;

  return (
    <div className="mx-auto w-full max-w-[1120px] pb-10 text-[#0B2C25]">

      {/* HEADER */}
      <header className="mb-4 flex items-start justify-between gap-5 sm:mb-7">
        <div>
          <h1 className="text-[19px] font-bold leading-tight tracking-tight sm:text-[30px] font-poppins">
            Ajouter une offre
          </h1>

          <p className="mt-1 font-poppins text-[13px] leading-snug text-[#0B2C25]/75 sm:mt-2 sm:text-[20px]">
            Donnez une autre vie à vos produits invendus
          </p>
        </div>

        <div className="mt-1 hidden shrink-0 items-center gap-3 md:flex">
          {/* Cloche unique du site (44px/glyphe 24px, badge non-lues MS5) */}
          <HeaderBellButton to="/merchant/notifications" />

          {/* Avatar réel MS1 -> compte commerçant */}
          <Link
            to="/merchant/account"
            aria-label="Mon compte"
            title="Mon compte"
            className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#E9E0D0] text-sm font-bold text-[#0B2C25] transition hover:opacity-90"
          >
            {profileUser?.avatarUrl && !avatarError ? (
              <img
                src={profileUser.avatarUrl}
                alt={profileUser.fullName || 'Mon compte'}
                className="size-full object-cover"
                onError={() => setAvatarError(true)}
              />
            ) : (
              headerInitials(profileUser)
            )}
          </Link>
        </div>
      </header>

      {/* PROGRESS INDICATOR */}
      <div className="mb-5 flex items-center justify-between gap-2 px-0 sm:mb-8 sm:px-2">
        {[
          { number: 1, title: 'Produit' },
          { number: 2, title: 'Prix et stock' },
          { number: 3, title: 'Vérification' },
        ].map((item, index) => (
          <React.Fragment key={item.number}>
            <div className="flex min-w-0 items-center gap-2 sm:gap-3">
              <div
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-sm sm:h-[58px] sm:w-[58px] sm:text-lg ${
                  step >= item.number
                    ? 'border-[#0B2C25] bg-[#0B2C25] text-white'
                    : 'border-[#0B2C25]/25 text-black/30'
                }`}
              >
                {step > item.number ? (
                  <Check size={27} />
                ) : (
                  item.number
                )}
              </div>

              <span
                className={`whitespace-nowrap text-[11px] sm:text-[17px] ${
                  step === item.number
                    ? 'font-medium text-[#0B2C25]'
                    : 'text-[#0B2C25]/55'
                }`}
              >
                {item.title}
              </span>
            </div>

            {index < 2 && (
              <div className="h-px min-w-[12px] flex-1 bg-[#0B2C25]/30 sm:mx-4" />
            )}
          </React.Fragment>
        ))}
      </div>

      {/* ERROR MESSAGE */}
      {error && (
        <div
          role="alert"
          className="mb-5 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"
        >
          <AlertCircle size={18} className="mt-0.5 shrink-0" />
          {error}
        </div>
      )}

      {/* STEP 1: PRODUCT */}
      {step === 1 && (
        <section
          className={`${cardClass} grid gap-5 sm:gap-8 lg:grid-cols-[312px_minmax(0,1fr)] lg:items-center lg:gap-[58px]`}
        >
          <label className="relative flex min-h-[185px] cursor-pointer flex-col items-center justify-center overflow-hidden rounded-[20px] border-[1.5px] border-dashed border-[#0B2C25]/45 bg-[#FFFAF0] p-4 text-center sm:min-h-[260px] sm:p-5 lg:h-[300px]">
            {photoPreviews.length > 0 ? (
              <div className="grid h-full w-full grid-cols-2 gap-2">
                {photoPreviews.map((src, index) => (
                  <img
                    key={src}
                    src={src}
                    alt={`Photo du produit ${index + 1}`}
                    className="h-full max-h-[260px] w-full rounded-xl object-cover"
                  />
                ))}
              </div>
            ) : (
              <>
                <ImagePlus size={44} strokeWidth={1.4} />

                <span className="mt-2 text-[16px] font-medium sm:mt-3 sm:text-[18px]">
                  Ajouter une photo
                </span>

                <span className="mt-2 max-w-[210px] text-[12px] leading-relaxed text-[#0B2C25]/60">
                  Glissez votre image ici ou cliquez pour parcourir
                </span>

                <span className="mt-3 rounded-full border border-[#0B2C25]/70 px-4 py-2 text-[12px] font-medium">
                  Choisir un fichier
                </span>

                <span className="mt-2 text-[11px] text-[#0B2C25]/45">
                  JPG ou PNG · 5 Mo max
                </span>
              </>
            )}

            <input
              type="file"
              accept="image/jpeg,image/png"
              multiple
              className="absolute inset-0 cursor-pointer opacity-0"
              onChange={(event) => handlePhotos(event.target.files)}
            />
          </label>

          <div className="space-y-4 sm:space-y-5">
            <div>
              <label className={labelClass} htmlFor="offer-name">
                Nom du produit
              </label>

              <input
                id="offer-name"
                className={inputClass}
                placeholder="ex: Pain complet"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>

            <div>
              <label className={labelClass} htmlFor="offer-category">
                Catégorie
              </label>

              <div className="relative">
                <select
                  id="offer-category"
                  className={`${inputClass} appearance-none pr-10`}
                  value={categoryId}
                  onChange={(event) =>
                    setCategoryId(event.target.value)
                  }
                >
                  <option value="">Choisir une catégorie</option>

                  {categories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.nameFr}
                    </option>
                  ))}
                </select>

                <ChevronDown
                  size={17}
                  className="pointer-events-none absolute right-4 top-3"
                />
              </div>
            </div>

            <div>
              <label className={labelClass} htmlFor="offer-description">
                Description
              </label>

              <textarea
                id="offer-description"
                rows={3}
                className={`${inputClass} h-[90px] resize-none py-3`}
                placeholder="Écrivez ici"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
              <p className="mt-1 text-[12px] leading-snug text-[#0B2C25]/60">
                10 caractères minimum : contenu, poids, état du produit…
              </p>
            </div>
          </div>
        </section>
      )}

      {/* STEP 2: PRICE AND STOCK */}
      {step === 2 && (
        <section
          className={`${cardClass} grid gap-5 sm:gap-8 lg:grid-cols-[312px_minmax(0,1fr)] lg:gap-[58px]`}
        >
          <div className="relative flex min-h-[300px] items-center justify-center overflow-hidden rounded-[20px] bg-[#FFFAF0]">
            {photoPreviews[0] ? (
              <img
                src={photoPreviews[0]}
                alt="Photo du produit"
                className="h-full max-h-[330px] w-full object-cover"
              />
            ) : (
              <Camera size={38} />
            )}

            <button
              type="button"
              onClick={() => setStep(1)}
              aria-label="Modifier la photo"
              className="absolute bottom-3 right-3 rounded-full bg-white/90 p-2 shadow"
            >
              <Edit2 size={18} />
            </button>
          </div>

          <div className="space-y-6">
            {/* PRICES */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className={labelClass} htmlFor="original-price">
                  Prix initial
                </label>

                <input
                  id="original-price"
                  type="number"
                  min="1"
                  className={inputClass}
                  placeholder="300 DA"
                  value={originalPrice}
                  onChange={(event) =>
                    setOriginalPrice(
                      event.target.value === ''
                        ? ''
                        : Number(event.target.value)
                    )
                  }
                />
              </div>

              <div>
                <label className={labelClass} htmlFor="discount-price">
                  Prix réduit
                </label>

                <input
                  id="discount-price"
                  type="number"
                  min="1"
                  className={inputClass}
                  placeholder="180 DA"
                  value={discountedPrice}
                  onChange={(event) =>
                    setDiscountedPrice(
                      event.target.value === ''
                        ? ''
                        : Number(event.target.value)
                    )
                  }
                />
              </div>
            </div>

            <p className="text-[11px] text-[#0B2C25]/65">
              {discount !== null && discount > 0
                ? `−${discount}% de réduction`
                : 'La réduction sera calculée automatiquement'}
            </p>

            {/* QUANTITY AND EXPIRY */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className={labelClass}>
                  Quantité disponible
                </label>

                <div className="flex h-[45px] w-[154px] items-center rounded-lg border border-black/15 bg-white">
                  <button
                    type="button"
                    aria-label="Diminuer la quantité"
                    onClick={() =>
                      setQuantity((value) => Math.max(1, value - 1))
                    }
                    className="flex h-full w-12 items-center justify-center border-r border-black/10"
                  >
                    <Minus size={16} />
                  </button>

                  <span className="flex-1 text-center">
                    {quantity}
                  </span>

                  <button
                    type="button"
                    aria-label="Augmenter la quantité"
                    onClick={() =>
                      setQuantity((value) => value + 1)
                    }
                    className="flex h-full w-12 items-center justify-center border-l border-black/10"
                  >
                    <Plus size={16} />
                  </button>
                </div>
              </div>

              <div>
                <label className={labelClass} htmlFor="expiry-date">
                  Date de péremption
                </label>

                <div className="relative">
                  <CalendarDays
                    size={16}
                    className="absolute left-3 top-3"
                  />

                  <input
                    id="expiry-date"
                    type="date"
                    min={today()}
                    className={`${inputClass} pl-10`}
                    value={expiryDate}
                    onChange={(event) =>
                      setExpiryDate(event.target.value)
                    }
                  />
                </div>
              </div>
            </div>

            {/* PICKUP TIME */}
            <div>
              <label className={labelClass}>
                Créneau de retrait
              </label>

              <p className="mb-2 text-[10px] text-[#0B2C25]/60">
                Quand les clients peuvent venir récupérer leur commande
              </p>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="relative">
                  <Clock3
                    size={15}
                    className="absolute left-3 top-3"
                  />

                  <input
                    aria-label="Heure de début du retrait"
                    type="time"
                    className={`${inputClass} pl-9`}
                    value={pickupStart}
                    onChange={(event) =>
                      setPickupStart(event.target.value)
                    }
                  />
                </div>

                <div className="relative">
                  <Clock3
                    size={15}
                    className="absolute left-3 top-3"
                  />

                  <input
                    aria-label="Heure de fin du retrait"
                    type="time"
                    className={`${inputClass} pl-9`}
                    value={pickupEnd}
                    onChange={(event) =>
                      setPickupEnd(event.target.value)
                    }
                  />
                </div>
              </div>
            </div>

            {/* PACKAGED PRODUCT TOGGLE */}
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-[15px] font-medium text-black">
                Produit emballé ?
              </span>

              <button
                type="button"
                role="switch"
                aria-checked={isPackaged}
                onClick={() => {
                  setIsPackaged((value) => !value);
                  setDatePhoto(null);
                  setDatePhotoPreview('');
                }}
                className={`relative h-7 w-[50px] rounded-full transition ${
                  isPackaged ? 'bg-[#0B2C25]' : 'bg-gray-300'
                }`}
              >
                <span
                  className={`absolute top-1 h-5 w-5 rounded-full bg-white transition ${
                    isPackaged ? 'left-[26px]' : 'left-1'
                  }`}
                />
              </button>

              <span className="text-[13px]">
                {isPackaged ? 'Oui' : 'Non'}
              </span>
            </div>

            <p className="text-[10px] leading-relaxed text-[#0B2C25]/65">
              Désactivez pour les produits frais (pain, viennoiseries) :
              aucune photo de date n’est demandée.
            </p>

            {/* DATE PHOTO UPLOAD */}
            {isPackaged && (
              <div className="relative">
                <label className="flex cursor-pointer flex-wrap items-center gap-4 rounded-2xl border-[1.5px] border-dashed border-[#0B2C25]/45 bg-[#FFFAF0] p-4">
                  <UploadCloud size={30} />

                  <span className="min-w-0 flex-1">
                    <strong className="block text-[13px] font-medium">
                      Photo de la date sur l’emballage
                    </strong>

                    <small className="mt-1 block text-[11px] text-[#0B2C25]/60">
                      Date bien visible (DLC, DDM ou EXP).
                      Elle sera présentée à l’étape suivante.
                    </small>

                    {datePhoto && (
                      <>
                        <small className="mt-1 block text-[#0B2C25]">
                          {datePhoto.name}
                        </small>
                        {datePhotoPreview && (
                          <img
                            src={datePhotoPreview}
                            alt="Aperçu de la photo de la date"
                            className="mt-2 h-12 w-20 rounded-lg border border-[#0B2C25]/15 object-cover"
                          />
                        )}
                      </>
                    )}
                  </span>

                  <span className="rounded-full border border-[#0B2C25]/70 px-4 py-2 text-[11px]">
                    {datePhoto ? 'Changer' : 'Choisir un fichier'}
                  </span>

                  <input
                    ref={datePhotoInputRef}
                    type="file"
                    accept="image/jpeg,image/png"
                    className="sr-only"
                    onChange={(event) =>
                      handleDatePhoto(event.target.files?.[0] ?? null)
                    }
                  />
                </label>

                {datePhoto && (
                  <button
                    type="button"
                    onClick={clearDatePhoto}
                    aria-label="Effacer la photo de la date"
                    title="Effacer la photo"
                    className="absolute -right-2 -top-2 z-10 flex h-7 w-7 items-center justify-center rounded-full bg-[#b22222] text-white shadow-md transition hover:bg-[#8f1c1c]"
                  >
                    <X size={15} />
                  </button>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* STEP 3: VERIFICATION */}
      {step === 3 && (
        <section
          className={`${cardClass} grid gap-5 sm:gap-8 lg:grid-cols-[312px_minmax(0,1fr)] lg:gap-[58px]`}
        >
          {/* PRODUCT IMAGE */}
          <div className="flex min-h-[300px] items-center justify-center overflow-hidden rounded-[20px] bg-[#FFFAF0]">
            {photoPreviews[0] ? (
              <img
                src={photoPreviews[0]}
                alt="Photo du produit"
                className="h-full max-h-[372px] w-full object-cover"
              />
            ) : (
              <Camera size={40} />
            )}
          </div>

          {/* VERIFICATION SUMMARY */}
          <div className="space-y-6">
            {/* PRODUCT SUMMARY */}
            <div>
              <div className="mb-4 flex items-center justify-between border-b border-black/10 pb-3">
                <h2 className="text-[20px] font-medium">
                  Produit
                </h2>

                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="text-[13px] font-medium text-[#17664E] underline"
                >
                  modifier
                </button>
              </div>

              <div className="space-y-3 text-[14px]">
                <div className="flex justify-between gap-4">
                  <span className="text-black/55">Nom</span>
                  <strong className="max-w-[60%] text-right font-medium">
                    {name}
                  </strong>
                </div>

                <div className="flex justify-between gap-4">
                  <span className="text-black/55">Catégorie</span>
                  <strong className="font-medium">
                    {categoryName}
                  </strong>
                </div>

                <div className="flex justify-between gap-4">
                  <span className="text-black/55">Description</span>
                  <strong className="max-w-[60%] text-right font-medium">
                    {description}
                  </strong>
                </div>
              </div>
            </div>

            {/* OFFER SUMMARY */}
            <div className="border-t border-black/10 pt-5">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-[20px] font-medium">
                  Offre
                </h2>

                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="text-[13px] font-medium text-[#17664E] underline"
                >
                  modifier
                </button>
              </div>

              <div className="space-y-3 text-[14px]">
                <div className="flex justify-between">
                  <span className="text-black/55">Prix initial</span>
                  <strong className="font-medium">
                    {formatPrice(originalPrice)}
                  </strong>
                </div>

                <div className="flex justify-between">
                  <span className="text-black/55">Prix réduit</span>
                  <strong className="font-medium">
                    {formatPrice(discountedPrice)}
                  </strong>
                </div>

                <div className="flex justify-between">
                  <span className="text-black/55">
                    Quantité disponible
                  </span>
                  <strong className="font-medium">
                    {quantity} pièces
                  </strong>
                </div>

                <div className="flex justify-between">
                  <span className="text-black/55">Péremption</span>
                  <strong className="font-medium">
                    {formatDate(expiryDate)}
                  </strong>
                </div>

                <div className="flex justify-between">
                  <span className="text-black/55">
                    Créneau de retrait
                  </span>
                  <strong className="font-medium">
                    {pickupStart || pickupEnd
                      ? `${pickupStart || '—'} – ${pickupEnd || '—'}`
                      : 'À définir'}
                  </strong>
                </div>
              </div>
            </div>

            {/* DATE VERIFICATION SECTION */}
            <div className="border-t border-black/10 pt-5">
              <div className="mb-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <ScanSearch size={21} />
                  <h2 className="text-[20px] font-medium">
                    Vérification de la date
                  </h2>
                </div>

                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="shrink-0 text-[13px] font-medium text-[#17664E] underline"
                >
                  modifier
                </button>
              </div>

              {isPackaged ? (
                <div className="space-y-4 rounded-[20px] bg-[#FFFAF0] p-5">
                  <div className="flex items-center gap-2">
                    <FileImage size={18} />
                    <h3 className="text-[14px] font-medium">
                      Photo de la date sur l'emballage
                    </h3>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-[150px_minmax(0,1fr)]">
                    {/* UPLOADED DATE PHOTO */}
                    <div className="relative flex min-h-[145px] items-center justify-center overflow-hidden rounded-xl border border-[#0B2C25]/15 bg-white">
                      {datePhotoPreview ? (
                        <img
                          src={datePhotoPreview}
                          alt="Photo de la date sur l'emballage"
                          className="h-full max-h-[190px] w-full object-contain"
                        />
                      ) : (
                        <div className="p-3 text-center text-[#0B2C25]/50">
                          <ImagePlus
                            size={32}
                            className="mx-auto mb-2"
                          />
                          <span className="text-xs">
                            Aucune photo disponible
                          </span>
                        </div>
                      )}
                      {datePhoto && (
                        <button
                          type="button"
                          onClick={clearDatePhoto}
                          aria-label="Effacer la photo de la date"
                          title="Effacer la photo"
                          className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-[#b22222] text-white shadow-md transition hover:bg-[#8f1c1c]"
                        >
                          <X size={15} />
                        </button>
                      )}
                    </div>

                    {/* OCR INFORMATION */}
                    <div className="space-y-3">
                      <div>
                        <span className="inline-flex items-center gap-2 rounded-full bg-[#FFF0D5] px-3 py-1.5 text-[11px] font-medium text-[#94651A]">
                          <Clock3 size={14} />
                          Prête pour vérification OCR (max 5 s)
                        </span>
                      </div>

                      <div>
                        <p className="text-xs text-[#0B2C25]/55">
                          Reconnaissance automatique de la date
                        </p>
                        <p className="mt-1 text-sm font-semibold text-[#0B2C25]">
                          Analysée à la publication (validation admin si incertaine ou &gt; 5 s)
                        </p>
                      </div>

                      <div>
                        <p className="text-xs text-[#0B2C25]/55">
                          Fichier sélectionné
                        </p>
                        <p className="mt-1 break-all text-xs text-[#0B2C25]">
                          {datePhoto?.name ?? 'Aucun fichier'}
                        </p>
                      </div>

                      <div className="flex flex-wrap gap-2 pt-1">
                        <label className="inline-flex cursor-pointer items-center rounded-full border border-[#0B2C25]/70 px-3.5 py-1.5 text-[11px] font-medium text-[#0B2C25] transition hover:bg-[#0B2C25] hover:text-white">
                          {datePhoto ? 'Changer la photo' : 'Choisir une photo'}
                          <input
                            ref={datePhotoStep3InputRef}
                            type="file"
                            accept="image/jpeg,image/png"
                            className="sr-only"
                            onChange={(event) =>
                              handleDatePhoto(event.target.files?.[0] ?? null)
                            }
                          />
                        </label>
                        {datePhoto && (
                          <button
                            type="button"
                            onClick={clearDatePhoto}
                            className="inline-flex items-center gap-1.5 rounded-full border border-[#b22222]/40 px-3.5 py-1.5 text-[11px] font-medium text-[#b22222] transition hover:bg-[#b22222] hover:text-white"
                          >
                            <X size={13} />
                            Effacer
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* ENTERED EXPIRY DATE */}
                  <div className="rounded-xl border border-[#0B2C25]/10 bg-white p-4">
                    <div className="flex items-center gap-2">
                      <CalendarDays
                        size={17}
                        className="text-[#0B2C25]/65"
                      />
                      <p className="text-xs text-[#0B2C25]/55">
                        Date de péremption saisie
                      </p>
                    </div>

                    <p className="mt-2 text-[17px] font-semibold text-[#0B2C25]">
                      {formatDate(expiryDate)}
                    </p>

                    <p className="mt-2 text-[11px] leading-relaxed text-[#0B2C25]/55">
                      Dès que vous cliquez sur « Publier l’offre », l’OCR compare
                      cette date avec la photo en 5 s maximum : si elle concorde,
                      l’offre est publiée directement ; sinon, elle passe en
                      validation administrateur.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="rounded-[20px] bg-[#FFFAF0] p-5">
                  <div className="flex items-center gap-2">
                    <Check size={19} className="text-[#17664E]" />
                    <p className="text-[15px] font-medium">
                      Produit frais : pas de vérification de date
                    </p>
                  </div>

                  <p className="mt-3 text-[13px] leading-relaxed text-black/60">
                    Ce type de produit ne possède pas de date imprimée
                    sur un emballage. La date de péremption est
                    enregistrée selon les informations saisies.
                  </p>

                  <div className="mt-4 rounded-xl border border-[#0B2C25]/10 bg-white p-4">
                    <p className="text-xs text-[#0B2C25]/55">
                      Date de péremption saisie
                    </p>
                    <p className="mt-1 font-semibold text-[#0B2C25]">
                      {formatDate(expiryDate)}
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {step === 3 && error && (
        <div
          role="alert"
          className="mt-6 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"
        >
          <AlertCircle size={18} className="mt-0.5 shrink-0" />
          {error}
        </div>
      )}

      {/* NAVIGATION BUTTONS */}
      <footer className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <Link
          to="/merchant/my-offers"
          className="rounded-[10px] border border-black/30 px-5 py-3 text-[13px] font-medium text-[#0B2C25]/75 hover:bg-white"
        >
          Annuler
        </Link>

        {step > 1 && (
          <button
            type="button"
            onClick={() => {
              setError(null);
              setStep((value) => value - 1);
            }}
            className="rounded-[10px] border border-[#0B2C25]/30 px-5 py-3 text-[13px] font-medium"
          >
            Retour
          </button>
        )}

        {step < 3 ? (
          <button
            type="button"
            disabled={loading}
            onClick={() => {
              if (validateStep()) {
                setStep((value) => value + 1);
              }
            }}
            className="inline-flex items-center gap-3 rounded-[10px] bg-[#0B2C25] px-5 py-3 text-[13px] font-semibold text-white hover:bg-[#124438] disabled:opacity-50"
          >
            Suivant
            <ArrowRight size={18} />
          </button>
        ) : (
          <button
            type="button"
            disabled={submitting || loading}
            onClick={handlePublish}
            className="rounded-[10px] bg-[#0B2C25] px-5 py-3 text-[13px] font-semibold text-white hover:bg-[#124438] disabled:opacity-50"
          >
            {submitting
              ? submittingMessage
              : 'Publier l’offre'}
          </button>
        )}
      </footer>

      {loading && (
        <p className="mt-3 text-center text-xs text-[#0B2C25]/55">
          Chargement des catégories et du commerce…
        </p>
      )}
    </div>
  );
};

export default CreateOfferPage;
