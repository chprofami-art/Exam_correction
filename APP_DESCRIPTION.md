# ProfAssistant AI - Documentation de l'Application

## Vue d'Ensemble
**ProfAssistant AI** est une application web métier conçue pour assister les enseignants dans la création de barèmes et la correction automatisée (assistée par Intelligence Artificielle) des copies d'examens ou d'exercices. L'application est architecturée autour de quatre vues principales (menus) qui communiquent ensemble pour offrir un flux de travail continu, allant de la conception du sujet jusqu'à l'exportation des notes finales globales.

Toutes les données sont stockées localement dans le navigateur de l'utilisateur (via `IndexedDB` et `localStorage`), assurant ainsi la confidentialité des notes et des copies des étudiants.

---

## 1. Description Détaillée des Menus (Vues)

### 1.1. Menu Principal (Tableau de Bord / Accueil)
C'est le point d'entrée de l'application (Sidebar : "Accueil"). Il sert de centre de contrôle pour la gestion du projet global.
* **Nouvelle Session :** Permet de réinitialiser complètement l'application (suppression des sujets, étudiants et copies actuels) via ou popup de confirmation pour démarrer un nouveau projet (ex: "Examen Final 2024"). Le nom du projet reste modifiable à tout moment dans l'en-tête de l'application.
* **Import / Export de Projet :** Permet de sauvegarder l'état complet du projet (Sujets, Étudiants, Exercices, Notes) sous format `JSON`, et de le recharger plus tard ou sur un autre ordinateur.
* **Monitorage des Ressources :** Affiche l'espace de stockage local utilisé (pour limiter à 100 Mo de copies scannées enregistrées dans IndexedDB) et la supervision du quota quotidien des appels à l'API LLM Gemini.

### 1.2. Éditeur de Sujet (Exam Editor)
C'est ici que l'enseignant construit sa base de correction. L'utilisateur peut y gérer plusieurs "Sujets" (ou Exercices).
* **Liste des Sujets :** Vue répertoriant tous les sujets créés, avec la possibilité de les éditer ou de les supprimer.
* **Création d'un Sujet (Extraction par l'IA) :** L'enseignant peut coller le texte brut de son examen. L'IA va automatiquement extraire, structurer et générer les questions (avec type QCM ou Ouverte) et formuler une proposition de "corrigé type".
* **Affinage manuel et IA :** Pour chaque question, l'enseignant peut modifier le barème (max points). Il peut également utiliser des fonctions manuelles : bouton "Résoudre par IA" (pour pré-mâcher le corrigé) ou "Affiner" (pour perfectionner le barème détaillé à partir d'un premier jet).
* **Gestion des QCM :** Support natif avec ajouts, modifications et suppressions d'options de réponses.

### 1.3. Gestion des Étudiants (Student Management)
C'est le tableau de bord de la classe et des notes finales.
* **Importation des Candidats :** Les enseignants peuvent ajouter les élèves un à un, utiliser l'**Ajout Multiple** par copier-coller d'une liste de noms, ou **Importer une Liste** via un fichier `.txt` ou `.csv`.
* **Grille de notation :** L'interface affiche sous forme de cartes synthétiques chaque élève avec :
  * La note totale obtenue.
  * Le détail des points obtenus pour chaque exercice / sujet corrigé.
* **Ajustement manuel (Surcharge) :** Les examinateurs peuvent modifier manuellement la note d'un exercice directement depuis la grille s'ils souhaitent accorder une révision post-correction à un étudiant.
* **Raccourcis contextuels :** Cliquer sur le nom de l'étudiant force le basculement vers la vue "Correction IA" (cf. 1.4) en pré-sélectionnant automatiquement cet étudiant pour un gain de temps majeur.
* **Exports Administratifs :** Boutons d'export de la classe globale avec le relevé de chaque élève et la note totale vers les formats `.xlsx` (Excel) et `.csv`.

### 1.4. Correction IA (AI Grading)
L'espace de traitement intensif qui connecte les copies physiques aux ressources du projet.
* **Sélecteurs Conjoints :** Des menus déroulants permettent de croiser un "Candidat" avec un "Sujet". 
* **Gestion partagée des médias (Copies) :**
  * L'enseignant peut importer (uploader) les photos ou scans de la copie d'un élève.
  * **Ingéniosité du système :** Les images sont "virtuellement communes" à tous les sujets pour un même élève. Si la copie de l'élève contient l'exercice A et l'exercice B sur le même scan, l'enseignant n'importe les images qu'une fois. Le système les gardera pour tous les autres sujets jusqu'à ce que l'enseignant décide de rajouter une page ou de vider les pages spécifiques d'un sujet en particulier.
  * L'interface inclut des manipulateurs d'images : réorganisation des pages, rotation (0°, 90°, 180°, 270°) et suppression individuelle.
* **Les moteurs de correction :**
  * **CORRIGER SUJET SEUL :** Envoie les images et le corrigé du sujet actuellement sélectionné à l'IA, qui va lire la copie, évaluer les réponses et produire une note et un feedback par question de ce sujet.
  * **CORRIGER TOUT (X exercices) :** Fonction multi-process qui lance la correction en parallèle de la même copie sur **l'ensemble** des différents sujets (exercices) configurés. Ceci permet de noter toute l'évaluation d'un élève en un seul clic !
* **Revue du Correcteur :** Après le passage de l'IA, un volet affiche les résultats question par question (avec retranscription de l'écriture manuscrite de l'élève lue par l'IA, le commentaire de l'IA, et la note). 
* **Audit Humain :** Un bouton "Éditer" sur chaque résultat permet à l'enseignant de réviser la note proposée ou de modifier le commentaire.
* **Export Qualitatif :** Bouton de téléchargement du bulletin de correction individuel au format PDF contenant l'en-tête (Nom, note finale), et des tableaux récapitulatifs du détail des remarques question par question à distribuer à l'élève.

---

## 2. Architecture et Relations des Données

Le flux relationnel garantit la consistance de l'application :

1. **Le Sujet (Exercise) :** Agit comme le moule de référence (Barème, liste des Questions, Corrigés).
2. **L'Étudiant (Student) :** Identité primaire.
3. **La Soumission (Submission) :** L'objet central de liaison. Il relie un `Étudiant` à un `Sujet`, et contient :
    * Les images de sa copie manuscrite (optimisées/compressées).
    * Les données de rotation adaptées au confort visuel.
    * Le statut de la copie (`pending` ou `graded`).
    * Les *Résultats* produits par l'IA ou manipulés par l'enseignant.
    * *L'adjustedScore* : Si l'enseignant s'est servi du menu Étudiant pour modifier arbitrairement la note globale.

Toutes ces vues sont solidement liées :
* Quand la **Correction IA** émet un bulletin (*Submission* passe à `graded`), les notes sont immédiatement agglomérées dans la vue **Gestion des Étudiants**.
* Modifier les métadonnées globales (Nom du projet depuis l'en-tête de l'application) se reflète instantanément sur les PDF générés depuis la **Correction IA**, ainsi que dans les données d'Export de **l'Accueil**.

### Optimisation et Limitation (UX)
* **Déduplication au stockage :** Pour ne pas saturer les 100 Mo d'IndexedDB imposés par le front-end, une image scannée partagée d'un étudiant pour le sujet 1 et le sujet 2 n'est physiquement enregistrée et comptée qu'une seule fois dans la taille de la base de données.

## 3. Workflow Standard (Séquence Utilisateur Idéale)

1. Je nomme mon projet (Editeur haut-de-page "Examen T1").
2. Je vais dans **Éditeur de Sujet**, je colle mon évaluation brute. L'IA me configure les barèmes de l'Exercice 1. Je fais de même pour l'Exercice 2.
3. Je vais dans **Gestion des Étudiant**, je colle ma liste d'appel (ex : 30 élèves) dans l'Ajout Multiple.
4. Je vais dans **Correction IA**. Je sélectionne mon premier élève. J'insère les 2 photos de sa copie. Je clique sur **"CORRIGER TOUT (2)"**.
5. Je relis les notes que l'IA a produites pour l'Exercice 1 et 2 en basculant de sujet. Si une note semble dure pour une question, je la modifie.
6. Je passe à l'élève suivant et répète.
7. Une fois terminé, je vais dans la **Gestion des Étudiants**, je clique sur "Export Excel" pour avoir ma grille globale de la promotion, exploitable sur le logiciel de vie scolaire. Je peux imprimer le PDF individuel pour chaque élève.
