import React, { memo } from 'react';
import {
  Beef,
  Cake,
  Coffee,
  Cookie,
  Croissant,
  CupSoda,
  Drumstick,
  Egg,
  Fish,
  Flame,
  Pizza,
  Salad,
  Sandwich,
  Soup,
  UtensilsCrossed,
  Wheat,
} from 'lucide-react';
import { Recipe } from '../types';

interface RecipeIconProps {
  recipe: Recipe;
  className?: string;
  variant?: 'cover' | 'compact';
}

// Curated 15-icon culinary set (replaces 45 eager icon imports while preserving rich food coverage)
const iconMapping: { keywords: string[]; Icon: React.ElementType }[] = [
  {
    keywords: [
      'shrimp', 'prawn', 'scampi', 'lobster', 'crab', 'clam', 'oyster', 'mussel', 'scallop',
      'squid', 'calamari', 'octopus', 'seafood', 'fish', 'salmon', 'tuna', 'cod', 'halibut',
      'trout', 'snapper', 'bass', 'mahi', 'tilapia', 'sardine', 'anchovy', 'mackerel', 'swordfish',
    ],
    Icon: Fish,
  },
  {
    keywords: [
      'chicken', 'turkey', 'poultry', 'duck', 'wings', 'drumsticks', 'biryani', 'tikka', 'tandoori',
    ],
    Icon: Drumstick,
  },
  {
    keywords: [
      'beef', 'steak', 'meatball', 'brisket', 'ribs', 'veal', 'sirloin', 'ribeye', 'tenderloin',
      'lamb', 'mutton', 'keema', 'nihari', 'haleem', 'pork', 'bacon', 'sausage', 'chorizo', 'meat',
    ],
    Icon: Beef,
  },
  {
    keywords: ['egg', 'omelet', 'frittata', 'quiche', 'shakshuka', 'scrambled', 'poached'],
    Icon: Egg,
  },
  {
    keywords: ['pizza', 'flatbread', 'calzone', 'focaccia', 'naan', 'paratha', 'roti'],
    Icon: Pizza,
  },
  {
    keywords: [
      'burger', 'sandwich', 'sub', 'panini', 'wrap', 'gyro', 'shawarma', 'kebab', 'falafel',
      'taco', 'burrito', 'enchilada', 'quesadilla', 'fajita', 'cutlet', 'patty', 'slider',
    ],
    Icon: Sandwich,
  },
  {
    keywords: [
      'soup', 'stew', 'broth', 'chili', 'chowder', 'bisque', 'gumbo', 'curry', 'ramen', 'pho',
      'aush', 'dal', 'lentil', 'daal', 'korma', 'masala', 'karahi', 'noodle', 'pasta', 'risotto',
    ],
    Icon: Soup,
  },
  {
    keywords: [
      'salad', 'slaw', 'tabbouleh', 'fattoush', 'caprese', 'spinach', 'kale', 'lettuce', 'arugula',
      'cabbage', 'hummus', 'dip', 'guacamole', 'salsa', 'chutney', 'raita', 'vegan', 'vegetarian', 'herb',
    ],
    Icon: Salad,
  },
  {
    keywords: [
      'cake', 'cupcake', 'muffin', 'brownie', 'cheesecake', 'torte', 'pie', 'tart', 'cobbler',
      'crisp', 'tres leches', 'pudding', 'kheer', 'halwa', 'ice cream', 'gelato', 'sorbet', 'dessert',
    ],
    Icon: Cake,
  },
  {
    keywords: ['cookie', 'biscuit', 'shortbread', 'macaron', 'biscotti', 'gingerbread', 'candy', 'chocolate', 'fudge', 'truffle'],
    Icon: Cookie,
  },
  {
    keywords: ['croissant', 'pastry', 'danish', 'strudel', 'eclair', 'cannoli', 'puff pastry', 'phyllo', 'donut', 'churro', 'beignet', 'samosa'],
    Icon: Croissant,
  },
  {
    keywords: ['coffee', 'espresso', 'latte', 'cappuccino', 'mocha', 'cold brew', 'tea', 'chai', 'matcha'],
    Icon: Coffee,
  },
  {
    keywords: [
      'soda', 'juice', 'lemonade', 'punch', 'smoothie', 'shake', 'lassi', 'sharbat', 'mojito',
      'cocktail', 'mocktail', 'martini', 'wine', 'beer', 'cider', 'beverage', 'drink',
    ],
    Icon: CupSoda,
  },
  {
    keywords: ['bread', 'sourdough', 'dough', 'flour', 'oat', 'grain', 'rice', 'tahdig', 'quinoa', 'couscous', 'fries', 'potato'],
    Icon: Wheat,
  },
  {
    keywords: ['spicy', 'fire', 'hot', 'grilled', 'bbq', 'barbecue', 'smoke', 'charred', 'skewer', 'roast'],
    Icon: Flame,
  },
];

interface SurfacePalette {
  lightBase: string;
  lightOrb1: string;
  lightOrb2: string;
  lightIcon: string;
  darkFrom: string;
  darkTo: string;
  darkGlow: string;
  darkIcon: string;
}

const MODERN_SURFACES: SurfacePalette[] = [
  // Burnished Saffron & Turmeric
  {
    lightBase: '#F0DFC2',
    lightOrb1: 'rgba(200, 128, 36, 0.24)',
    lightOrb2: 'rgba(176, 86, 114, 0.14)',
    lightIcon: '#472708',
    darkFrom: '#332718',
    darkTo: '#1F170E',
    darkGlow: 'rgba(238, 180, 92, 0.30)',
    darkIcon: '#FCF4E6',
  },
  // Kashmiri Terracotta & Clay
  {
    lightBase: '#EED7CB',
    lightOrb1: 'rgba(186, 78, 52, 0.22)',
    lightOrb2: 'rgba(208, 134, 48, 0.18)',
    lightIcon: '#4A1D12',
    darkFrom: '#36201B',
    darkTo: '#211310',
    darkGlow: 'rgba(228, 128, 98, 0.30)',
    darkIcon: '#FCEEE9',
  },
  // Cardamom & Pistachio Leaf
  {
    lightBase: '#DCE9DB',
    lightOrb1: 'rgba(68, 140, 92, 0.24)',
    lightOrb2: 'rgba(204, 142, 62, 0.16)',
    lightIcon: '#1B3424',
    darkFrom: '#1E3026',
    darkTo: '#131D17',
    darkGlow: 'rgba(118, 194, 146, 0.30)',
    darkIcon: '#E5F3EA',
  },
  // Jaipur Peacock Indigo
  {
    lightBase: '#D8E4EC',
    lightOrb1: 'rgba(56, 116, 152, 0.24)',
    lightOrb2: 'rgba(92, 150, 142, 0.16)',
    lightIcon: '#183040',
    darkFrom: '#1B2933',
    darkTo: '#111A21',
    darkGlow: 'rgba(114, 178, 214, 0.30)',
    darkIcon: '#E4F0F7',
  },
  // Pomegranate & Rosewater
  {
    lightBase: '#EEDAE2',
    lightOrb1: 'rgba(164, 68, 102, 0.22)',
    lightOrb2: 'rgba(206, 132, 86, 0.16)',
    lightIcon: '#4A1C2E',
    darkFrom: '#321F27',
    darkTo: '#1E1217',
    darkGlow: 'rgba(222, 132, 166, 0.30)',
    darkIcon: '#FAEBF0',
  },
  // Toasted Clove & Sandstone
  {
    lightBase: '#E8DEC9',
    lightOrb1: 'rgba(146, 104, 64, 0.24)',
    lightOrb2: 'rgba(196, 144, 72, 0.16)',
    lightIcon: '#3B2918',
    darkFrom: '#2F251D',
    darkTo: '#1D1712',
    darkGlow: 'rgba(214, 172, 124, 0.28)',
    darkIcon: '#F5ECE2',
  },
];

function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

const RecipeIcon = memo(function RecipeIcon({
  recipe,
  className = '',
  variant = 'cover',
}: RecipeIconProps) {
  const title = recipe.title.toLowerCase();
  const cuisine = recipe.cuisine?.toLowerCase() || '';
  const mealType = recipe.mealType?.toLowerCase() || '';
  const textToSearch = `${title} ${cuisine} ${mealType}`;

  let Icon: React.ElementType = UtensilsCrossed;
  for (const mapping of iconMapping) {
    if (mapping.keywords.some((keyword) => textToSearch.includes(keyword))) {
      Icon = mapping.Icon;
      break;
    }
  }

  const surface =
    MODERN_SURFACES[hashString(`${recipe.title}-${recipe.cuisine || ''}`) % MODERN_SURFACES.length];

  const surfaceVars = {
    '--ri-light-base': surface.lightBase,
    '--ri-light-orb1': surface.lightOrb1,
    '--ri-light-orb2': surface.lightOrb2,
    '--ri-light-icon': surface.lightIcon,
    '--ri-dark-from': surface.darkFrom,
    '--ri-dark-to': surface.darkTo,
    '--ri-dark-glow': surface.darkGlow,
    '--ri-dark-icon': surface.darkIcon,
  } as React.CSSProperties;

  if (variant === 'compact') {
    return (
      <span
        style={surfaceVars}
        className={`relative flex items-center justify-center overflow-hidden recipe-cover-surface ${className}`}
      >
        <Icon className="relative z-10 w-[34%] h-[34%] opacity-85" strokeWidth={1.6} />
      </span>
    );
  }

  return (
    <span
      style={surfaceVars}
      className={`relative flex items-center justify-center overflow-hidden recipe-cover-surface ${className}`}
    >
      <Icon
        className="relative z-10 w-[24%] h-[24%] min-w-[44px] min-h-[44px] max-w-[74px] max-h-[74px] opacity-85"
        strokeWidth={1.35}
      />
    </span>
  );
});

export default RecipeIcon;
